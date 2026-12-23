import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv } from '../../test-support/env';
import { buildExport, importExport, resetData } from '../data';
import { groupUngroupedTabs, undoGrouping } from '../groups';
import { updateGroupSettings } from '../settings';
import { createSiteRegistry, type SiteRegistry } from '../sites';
import { setCommitPolls } from '../snapshots';
import { renameTag, tagPage } from '../tags';
import { applyChange } from '../tags/subtree';
import {
  collectPages,
  deleteWorkspace,
  handleGroupUpdated,
  linkGroup,
  listWorkspaces,
  matchWorkspace,
  openWorkspace,
  pendingRenames,
  readLinks,
  resolveRename,
  saveGroupAsWorkspace,
  saveWorkspace,
  syncLinks,
} from './index';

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

const win = async () => (await env.api.windows.getAll())[0]?.id as number;
const tagIt = (url: string, ...tags: string[]) =>
  tagPage(env.db, { url, title: url }, tags, { now });
const ws = (name: string, include: string[], exclude: string[] = []) =>
  saveWorkspace(env.db, { name, color: 'purple', include, exclude }, clock);
const openUrls = async () => (await env.api.tabs.query({})).map((t) => t.url || t.pendingUrl);
const countOf = async (url: string) => (await openUrls()).filter((u) => u === url).length;
const groups = () => env.api.tabGroups.query({});
const A = 'https://a.example/';
const B = 'https://b.example/';
const OLD = 'https://old.example/';

describe('matching', () => {
  const items = [
    { id: 1, tagNames: ['Auth'] },
    { id: 2, tagNames: ['api', 'old'] },
    { id: 3, tagNames: ['other'] },
  ];
  it('any include tag matches; exclude wins and names the tag', () => {
    const r = matchWorkspace({ include: ['auth', 'api'], exclude: ['Old'] }, items);
    expect(r.matched.map((i) => i.id)).toEqual([1]);
    expect(r.bumped).toEqual([{ item: items[1], because: ['Old'] }]);
  });
  it('an empty include matches nothing', () => {
    expect(matchWorkspace({ include: [], exclude: [] }, items)).toEqual({
      matched: [],
      bumped: [],
    });
  });
  it('the same tag in both lists bumps every page with it', () => {
    const r = matchWorkspace({ include: ['auth'], exclude: ['auth'] }, items);
    expect(r.matched).toEqual([]);
    expect(r.bumped.map((b) => b.because)).toEqual([['auth']]);
  });
});

describe('store and tag changes', () => {
  it('refuses a taken name without overwriting', async () => {
    await ws('Work', ['a']);
    await expect(ws('work', ['b'])).rejects.toThrow('taken');
    expect((await listWorkspaces(env.db))[0]?.include).toEqual(['a']);
  });
  it('a tag rename and a merge rewrite it; a delete takes the term out', async () => {
    await tagIt(A, 'auth');
    await tagIt(B, 'login');
    await ws('w', ['auth', 'login'], ['auth']);
    await renameTag(env.db, 'auth', 'sso', { now });
    expect((await listWorkspaces(env.db))[0]).toMatchObject({
      include: ['sso', 'login'],
      exclude: ['sso'],
    });
    await renameTag(env.db, 'sso', 'login', { now });
    expect((await listWorkspaces(env.db))[0]).toMatchObject({
      include: ['login'],
      exclude: ['login'],
    });
    await applyChange(env.db, { op: 'delete', name: 'login', scope: 'only' }, now());
    expect((await listWorkspaces(env.db))[0]).toMatchObject({ include: [], exclude: [] });
  });
});

describe('open as a group', () => {
  beforeEach(async () => {
    await tagIt(A, 'w');
    await tagIt(B, 'w');
    await tagIt(OLD, 'w', 'old');
  });

  it('opens matches only, as a titled coloured group, then jumps on the second open', async () => {
    const w = await ws('work', ['w'], ['old']);
    const windowId = await win();
    const first = await openWorkspace(deps, w.id, { windowId });
    expect(first).toMatchObject({ status: 'opened', opened: 2 });
    expect(await countOf(OLD)).toBe(0);
    expect(await groups()).toMatchObject([{ title: 'work', color: 'purple' }]);
    const again = await openWorkspace(deps, w.id, { windowId });
    expect(again.status).toBe('jumped');
    expect(await countOf(A)).toBe(1);
    expect((await groups()).length).toBe(1);
  });

  it('lazy loads all but the landing tab', async () => {
    const w = await ws('work', ['w'], ['old']);
    await openWorkspace(deps, w.id, { windowId: await win() });
    const mine = (await env.api.tabs.query({})).filter((t) =>
      [A, B].includes(t.url || t.pendingUrl || '')
    );
    expect(mine.filter((t) => t.discarded)).toHaveLength(1);
    expect(mine.find((t) => t.active)?.discarded).not.toBe(true);
  });

  it('does not duplicate or move a page already open, and says where it is', async () => {
    const w = await ws('work', ['w'], ['old']);
    const t = env.api.fake.addTab({ url: A, active: false });
    const gid = await env.api.tabs.group({ tabIds: t.id });
    await env.api.tabGroups.update(gid, { title: 'mine' });
    const r = await openWorkspace(deps, w.id, { windowId: await win() });
    expect(r).toMatchObject({ status: 'opened', opened: 1 });
    expect(r.status === 'opened' && r.elsewhere).toMatchObject([{ tabId: t.id, place: 'mine' }]);
    expect(await countOf(A)).toBe(1);
    expect((await env.api.tabs.get(t.id)).groupId).toBe(gid);
  });

  it('never links or alters a shared group with the same title', async () => {
    const w = await ws('work', ['w'], ['old']);
    const t = env.api.fake.addTab({ url: 'https://s.example/', active: false });
    const gid = await env.api.tabs.group({ tabIds: t.id });
    await env.api.tabGroups.update(gid, { title: 'work', color: 'grey' });
    env.api.fake.setGroupShared(gid, true);
    await openWorkspace(deps, w.id, { windowId: await win() });
    expect(await env.api.tabGroups.get(gid)).toMatchObject({ color: 'grey' });
    expect(await env.api.tabs.query({ groupId: gid })).toHaveLength(1);
    expect((await readLinks(env.api))[gid]).toBeUndefined();
    expect((await groups()).length).toBe(2);
  });

  it('asks before more than 20 tabs, and only a fresh token opens them', async () => {
    for (let i = 0; i < 21; i += 1) await tagIt(`https://n${i}.example/`, 'big');
    const w = await ws('big', ['big']);
    const windowId = await win();
    const ask = await openWorkspace(deps, w.id, { windowId });
    expect(ask.status).toBe('confirm');
    expect((await groups()).length).toBe(0);
    const stale = await openWorkspace(deps, w.id, { windowId, confirm: 'workspace:x:21@1' });
    expect(stale.status).toBe('confirm');
    const done = await openWorkspace(deps, w.id, {
      windowId,
      confirm: ask.status === 'confirm' ? ask.token : '',
    });
    expect(done).toMatchObject({ status: 'opened', opened: 21 });
  });

  it('never opens a private page', async () => {
    await sites.create({ pattern: 'b.example', private: true });
    const w = await ws('work', ['w'], ['old']);
    await openWorkspace(deps, w.id, { windowId: await win() });
    expect(await countOf(B)).toBe(0);
    expect(await countOf(A)).toBe(1);
  });

  it('honours "new window"', async () => {
    const w = await ws('work', ['w'], ['old']);
    const windowId = await win();
    await updateGroupSettings(env.api, { workspaceOpen: 'window' });
    await openWorkspace(deps, w.id, { windowId });
    expect((await groups())[0]?.windowId).not.toBe(windowId);
  });
});

describe('links and renames', () => {
  const grouped = async (title: string) => {
    const t = env.api.fake.addTab({ url: A, active: false });
    const gid = await env.api.tabs.group({ tabIds: t.id });
    await env.api.tabGroups.update(gid, { title });
    return gid;
  };

  it('ignores its own echo and offers a rename for a real one', async () => {
    const w = await ws('work', ['w']);
    const gid = await grouped('work');
    await linkGroup(deps, w.id, gid);
    await handleGroupUpdated(deps, await env.api.tabGroups.get(gid));
    expect(await pendingRenames(deps)).toEqual([]);
    await env.api.tabGroups.update(gid, { title: 'new' });
    await handleGroupUpdated(deps, await env.api.tabGroups.get(gid));
    expect(await pendingRenames(deps)).toMatchObject([{ name: 'work', title: 'new' }]);
    await resolveRename(deps, gid, 'rename');
    expect((await listWorkspaces(env.db))[0]?.name).toBe('new');
    expect(await pendingRenames(deps)).toEqual([]);
  });

  it('unlink keeps the workspace name', async () => {
    const w = await ws('work', ['w']);
    const gid = await grouped('work');
    await linkGroup(deps, w.id, gid);
    await env.api.tabGroups.update(gid, { title: 'else' });
    await handleGroupUpdated(deps, await env.api.tabGroups.get(gid));
    await resolveRename(deps, gid, 'unlink');
    expect((await listWorkspaces(env.db))[0]?.name).toBe('work');
    expect((await readLinks(env.api))[gid]).toBeUndefined();
  });

  it('a group that became shared is unlinked and offers nothing', async () => {
    const w = await ws('work', ['w']);
    const gid = await grouped('work');
    await linkGroup(deps, w.id, gid);
    env.api.fake.setGroupShared(gid, true);
    await handleGroupUpdated(deps, {
      ...(await env.api.tabGroups.get(gid)),
      title: 'theirs',
    });
    expect((await readLinks(env.api))[gid]).toBeUndefined();
    expect(await pendingRenames(deps)).toEqual([]);
  });

  it('deleting a workspace leaves the group and its tabs', async () => {
    const w = await ws('work', ['w']);
    await grouped('work');
    await deleteWorkspace(deps, w.id);
    expect((await groups()).length).toBe(1);
    expect(await countOf(A)).toBe(1);
  });
});

describe('save a group as a workspace', () => {
  const group = async (title: string, ...urls: string[]) => {
    const ids = urls.map((url) => env.api.fake.addTab({ url, active: false }).id);
    const gid = await env.api.tabs.group({ tabIds: ids });
    await env.api.tabGroups.update(gid, { title, color: 'cyan' });
    return gid;
  };

  it('keeps existing tags, skips private pages', async () => {
    await sites.create({ pattern: 'b.example', private: true });
    await tagIt(A, 'keep');
    const gid = await group('Ledger UI', A, B);
    await saveGroupAsWorkspace(deps, gid, { now });
    expect(await listWorkspaces(env.db)).toMatchObject([
      { name: 'Ledger UI', color: 'cyan', include: ['Ledger-UI'] },
    ]);
    const pages = await env.db.pages.toArray();
    expect(pages.map((p) => p.url)).toEqual([A]);
    expect(pages[0]?.tagIds).toHaveLength(2);
  });

  it('refuses a shared group and never overwrites an existing workspace', async () => {
    const gid = await group('work', A);
    env.api.fake.setGroupShared(gid, true);
    expect((await saveGroupAsWorkspace(deps, gid, { now })).saved).toBe(false);
    env.api.fake.setGroupShared(gid, false);
    await ws('work', ['mine']);
    expect((await saveGroupAsWorkspace(deps, gid, { now })).saved).toBe(false);
    expect((await listWorkspaces(env.db))[0]?.include).toEqual(['mine']);
    expect(await env.db.pages.count()).toBe(0);
  });
});

describe('group ungrouped tabs by workspace', () => {
  it('groups matching tabs, leaves bumped ones, and undoes', async () => {
    await tagIt(A, 'w');
    await tagIt(B, 'w');
    await tagIt(OLD, 'w', 'old');
    await ws('work', ['w'], ['old']);
    const ids = [A, B, OLD].map((url) => env.api.fake.addTab({ url, active: false }).id);
    const r = await groupUngroupedTabs({ ...deps, sites }, await win(), 'workspace');
    expect(r).toMatchObject({ status: 'grouped', tabs: 2 });
    expect(await groups()).toMatchObject([{ title: 'work', color: 'purple' }]);
    expect((await env.api.tabs.get(ids[2] as number)).groupId).toBe(-1);
    if (r.status === 'grouped') await undoGrouping({ ...deps, sites }, r.undoId);
    expect(await groups()).toEqual([]);
  });
});

describe('export, import and reset', () => {
  it('round-trips workspaces, keeps a local one of the same name, and reset clears them', async () => {
    await ws('work', ['w'], ['old']);
    const { json } = await buildExport(env.api, env.db, { now, appVersion: '1', sites });
    await resetData({ api: env.api, db: env.db, locks: env.locks, now });
    expect(await listWorkspaces(env.db)).toEqual([]);
    const load = () =>
      importExport({ api: env.api, db: env.db, locks: env.locks, now, sites }, json, {
        includeSettings: false,
      });
    expect(await load()).toMatchObject({ ok: true, workspacesAdded: 1 });
    const [w] = await listWorkspaces(env.db);
    expect(w).toMatchObject({ name: 'work', include: ['w'], exclude: ['old'], color: 'purple' });
    await saveWorkspace(
      env.db,
      { ...(w as never as object), include: ['x'] } as never,
      now(),
      w?.id
    );
    expect(await load()).toMatchObject({ workspacesAdded: 0, workspacesKept: 1 });
    expect((await listWorkspaces(env.db))[0]?.include).toEqual(['x']);
  });
});

describe('import reports what it left out', () => {
  const load = (json: string) =>
    importExport({ api: env.api, db: env.db, locks: env.locks, now, sites }, json, {
      includeSettings: false,
    });
  it('counts invalid rows and rows past the limit', async () => {
    await ws('extra', ['w']);
    const { json } = await buildExport(env.api, env.db, { now, appVersion: '1', sites });
    const file = JSON.parse(json);
    file.workspaces.push({ name: '', color: 'blue', include: [], exclude: [] });
    await env.db.workspaces.clear();
    for (let i = 0; i < 200; i += 1) await ws(`n${i}`, ['w']);
    expect(await load(JSON.stringify(file))).toMatchObject({
      workspacesAdded: 0,
      workspacesOverLimit: 1,
      rejected: { workspaces: 1 },
    });
    expect(await env.db.workspaces.count()).toBe(200);
  });
});

describe('export and import of auto-tag opt-outs', () => {
  const load = (json: string) =>
    importExport({ api: env.api, db: env.db, locks: env.locks, now, sites }, json, {
      includeSettings: true,
    });
  it('keeps autoTags: false, also on the built-in rule', async () => {
    await sites.create({ pattern: 'a.example', autoTags: false });
    await sites.update('builtin-auto-tags', { pattern: '*.*', autoTags: false });
    const { json } = await buildExport(env.api, env.db, { now, appVersion: '1', sites });
    env.close();
    env = makeEnv();
    sites = createSiteRegistry({ api: env.api, db: env.db, locks: env.locks, now });
    await sites.ready();
    await load(json);
    const off = sites.rules().filter((r) => r.autoTags === false);
    expect(off.map((r) => r.pattern).sort()).toEqual(['*.*', 'a.example']);
  });
});

describe('private windows and private sites', () => {
  it('an incognito tab is not a match, a jump target or a group to link', async () => {
    await tagIt(A, 'w');
    const w = await ws('work', ['w']);
    const t = env.api.fake.addTab({ url: A, active: false });
    env.api.fake.setIncognito(t.id, true);
    const gid = await env.api.tabs.group({ tabIds: t.id });
    await env.api.tabGroups.update(gid, { title: 'work' });
    await syncLinks(deps);
    expect((await readLinks(env.api))[gid]).toBeUndefined();
    expect((await collectPages(env.api, env.db, sites))[0]?.tab).toBeUndefined();
    expect((await saveGroupAsWorkspace(deps, gid, { now })).saved).toBe(false);
    expect((await listWorkspaces(env.db))[0]?.id).toBe(w.id);
  });

  it('a private open tab is not collected, and saving its group does not tag it', async () => {
    await sites.create({ pattern: 'b.example', private: true });
    const t = env.api.fake.addTab({ url: B, active: false });
    expect(await collectPages(env.api, env.db, sites)).toEqual([]);
    const gid = await env.api.tabs.group({ tabIds: t.id });
    await env.api.tabGroups.update(gid, { title: 'secret' });
    await saveGroupAsWorkspace(deps, gid, { now });
    expect(await env.db.pages.count()).toBe(0);
  });
});
