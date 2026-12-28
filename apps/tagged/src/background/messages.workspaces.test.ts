import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UI_NEXT_KEY } from '../domain/settings/ui-next';
import { setCommitPolls } from '../domain/snapshots';
import { makeShelfEnv, type ShelfEnv } from '../test-support/shelf-env';
import { createMessageRouter, MESSAGE_TYPE, type MessageResponse } from './messages';

setCommitPolls(0);

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const ORIGIN = `chrome-extension://${ID}`;
const fullTab = { id: ID, url: `${ORIGIN}/tagged.html`, frameId: 0, tab: { id: 1 } };
const popup = { id: ID, url: `${ORIGIN}/popup.html` };

let e: ShelfEnv;
let router: ReturnType<typeof createMessageRouter>;
beforeEach(() => {
  e = makeShelfEnv();
  router = createMessageRouter(
    { api: e.api, db: e.db, mru: e.mru, sites: e.sites, locks: e.locks, now: e.deps.now },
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
  return r.value as never as Record<string, never>;
};
const def = { name: 'work', color: 'blue', include: ['w'], exclude: ['old'] };
const bad = { ok: false, error: 'bad-request' };

describe('workspaces messages', () => {
  it('saves, previews the bumped reason, lists in @ and > modes, and opens', async () => {
    await value('tags.tagPage', { url: 'https://a.example/', tags: ['w'] });
    await value('tags.tagPage', { url: 'https://o.example/', tags: ['w', 'old'] });
    const { id } = await value('workspaces.save', def);
    const preview = await value('workspaces.preview', { include: ['w'], exclude: ['old'] });
    expect(preview).toMatchObject({
      matched: [{ url: 'https://a.example/' }],
      bumped: [{ url: 'https://o.example/', because: ['old'] }],
    });
    expect(await value('palette.query', { input: '@wo' })).toMatchObject({
      results: [{ kind: 'workspace', workspace: { id, name: 'work' } }],
    });
    const { commands } = await value('commands.list', { filter: 'open workspace' });
    expect(commands).toContainEqual(expect.objectContaining({ id: `open-workspace:${id}` }));
    expect(await value('commands.run', { id: `open-workspace:${id}` })).toMatchObject({
      summary: 'Opened @work: 1 tab',
    });
  });

  it('says which excluded tags no longer exist', async () => {
    await value('workspaces.save', { name: 'E', color: 'blue', include: ['w'], exclude: ['gone'] });
    const preview = await value('workspaces.preview', { include: ['w'], exclude: ['gone'] });
    expect(preview.emptyExcludes).toEqual(['gone']);
    const list = await value('workspaces.list', {});
    const [saved] = list.workspaces as unknown as Array<{ preview: { emptyExcludes: string[] } }>;
    expect(saved?.preview.emptyExcludes).toEqual(['gone']);
  });

  it('rejects a taken name, bad input, and editing from the popup', async () => {
    await value('workspaces.save', def);
    expect(await call('workspaces.save', { ...def, name: 'WORK' })).toEqual(bad);
    expect(await call('workspaces.save', { ...def, color: 'beige' })).toEqual(bad);
    expect(await call('workspaces.save', { ...def, name: 'x' }, popup)).toEqual(bad);
    expect(await call('workspaces.delete', { id: 'x' }, popup)).toEqual(bad);
    expect(await call('workspaces.renameResolve', { groupId: 1, action: 'x' })).toEqual(bad);
    expect(await e.db.workspaces.count()).toBe(1);
  });

  it('guards every editing message and argument; opening is allowed from the popup', async () => {
    const { id } = await value('workspaces.save', def);
    expect(await call('workspaces.list', {}, popup)).toEqual(bad);
    expect(await call('workspaces.preview', { include: [], exclude: [] }, popup)).toEqual(bad);
    expect(await call('workspaces.link', { id, groupId: 1 }, popup)).toEqual(bad);
    expect(await call('workspaces.link', { id, groupId: 'x' })).toEqual(bad);
    expect(await call('workspaces.open', { id, where: 'elsewhere' })).toEqual(bad);
    expect(await call('workspaces.open', { id, add: 'yes' })).toEqual(bad);
    expect((await call('workspaces.open', { id }, popup)).ok).toBe(true);
  });

  it('offers to link a same-titled group, and saving under its name asks first', async () => {
    const { id } = await value('workspaces.save', def);
    const tab = e.api.fake.addTab({ url: 'https://a.example/', active: true });
    const groupId = await e.api.tabs.group({ tabIds: tab.id });
    await e.api.tabGroups.update(groupId, { title: 'Work' });
    expect(await value('workspaces.list', {})).toMatchObject({
      workspaces: [{ grouped: false, linkable: [groupId] }],
    });
    const run = (confirm?: string) =>
      value(
        'commands.run',
        { id: 'save-group-workspace', ...(confirm ? { confirm } : {}) },
        { ...fullTab, tab: { id: tab.id } }
      );
    const ask = (await run()) as never as { confirm: { token: string } };
    expect(ask.confirm.token).toBeTruthy();
    expect(await run(ask.confirm.token)).toMatchObject({
      summary: expect.stringContaining('Updated @work'),
    });
    expect(await value('workspaces.list', {})).toMatchObject({
      workspaces: [{ id, grouped: true, linkable: [], include: ['w', 'Work'] }],
    });
  });
});
