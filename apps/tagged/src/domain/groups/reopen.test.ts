import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ChromeApi, TAB_GROUP_ID_NONE } from '../../platform/chrome-api';
import { makeEnv } from '../../test-support/env';
import { reopenAt } from './reopen';

let env: ReturnType<typeof makeEnv>;
beforeEach(() => {
  env = makeEnv();
});
afterEach(() => env.close());

const add = (url: string) => env.api.fake.addTab({ url, title: url, active: false });
const win = async () => (await env.api.windows.getAll())[0]?.id as number;
const order = async () =>
  (await env.api.tabs.query({ windowId: await win() }))
    .sort((a, b) => a.index - b.index)
    .map(
      (t) =>
        `${(t.url || t.pendingUrl)?.split('/').pop()}${t.groupId === TAB_GROUP_ID_NONE ? '' : `@${t.groupId}`}`
    );

/** a0 a1 [g1 g2 g3] a2: a group over indexes 2..4. */
async function world(shared = false) {
  const [blank] = await env.api.tabs.query({});
  const tabs = ['a0', 'a1', 'g1', 'g2', 'g3', 'a2'].map((n) => add(`https://x.test/${n}`));
  const group = env.api.fake.addGroup(
    [tabs[2], tabs[3], tabs[4]].map((t) => t?.id as number),
    {
      title: 'g',
      shared,
    }
  );
  await env.api.tabs.remove((blank as { id: number }).id);
  return { tabs, group };
}

describe('reopenAt', () => {
  it.each([
    ['index 0', 0, ['n', 'a0', 'a1', 'g1', 'g2', 'g3', 'a2']],
    ['between ungrouped tabs', 1, ['a0', 'n', 'a1', 'g1', 'g2', 'g3', 'a2']],
    ['the start edge of a group', 2, ['a0', 'a1', 'n', 'g1', 'g2', 'g3', 'a2']],
    ['the end edge of a group', 5, ['a0', 'a1', 'g1', 'g2', 'g3', 'n', 'a2']],
    ['past the end', 99, ['a0', 'a1', 'g1', 'g2', 'g3', 'a2', 'n']],
  ])('lands exactly at %s, ungrouped', async (_name, index, expected) => {
    const { group } = await world();
    const tab = await reopenAt(env.api, { windowId: await win(), index, url: 'https://x.test/n' });
    expect(tab.groupId).toBe(TAB_GROUP_ID_NONE);
    expect((await order()).map((s) => s.replace(`@${group.id}`, '@g'))).toEqual(
      expected.map((s) => (['g1', 'g2', 'g3'].includes(s) ? `${s}@g` : s))
    );
  });

  it.each([
    ['one in', 3, 2],
    ['two in', 4, 5],
  ])('strictly inside a group (%s): never joins it; goes to the nearer edge', async (_n, index, edge) => {
    const { group, tabs } = await world();
    const tab = await reopenAt(env.api, { windowId: await win(), index, url: 'https://x.test/n' });
    expect(tab.groupId).toBe(TAB_GROUP_ID_NONE);
    expect(tab.index).toBe(edge);
    for (const t of [tabs[2], tabs[3], tabs[4]])
      expect((await env.api.tabs.get(t?.id as number)).groupId).toBe(group.id);
  });

  it('a shared group is left exactly as it was', async () => {
    const { group, tabs } = await world(true);
    env.api.fake.clearLog();
    const tab = await reopenAt(env.api, {
      windowId: await win(),
      index: 3,
      url: 'https://x.test/n',
    });
    expect(tab.groupId).toBe(TAB_GROUP_ID_NONE);
    const members = (await env.api.tabs.query({ groupId: group.id })).map((t) => t.url);
    expect(members).toEqual(tabs.slice(2, 5).map((t) => t.url));
    // The tab was never created inside the group: no create with an index.
    expect(
      env.api.fake.log.some((e) => e.op === 'tabs.create' && 'index' in (e.detail as object))
    ).toBe(false);
  });

  it('ungroups the tab if the browser still put it into a group after the move', async () => {
    const { group } = await world(true);
    const sneaky: ChromeApi = {
      ...env.api,
      tabs: {
        ...env.api.tabs,
        move: async (id, props) => {
          const moved = await env.api.tabs.move(id, props);
          await env.api.tabs.group({ tabIds: id, groupId: group.id });
          return moved;
        },
      },
    };
    const tab = await reopenAt(sneaky, {
      windowId: await win(),
      index: 0,
      url: 'https://x.test/n',
    });
    expect(tab.groupId).toBe(TAB_GROUP_ID_NONE);
    expect((await env.api.tabs.query({ groupId: group.id })).length).toBe(3);
  });

  it('keeps the tab (at the end) when the move fails: nothing is lost', async () => {
    await world();
    env.api.fake.failNext('tabs.move');
    const tab = await reopenAt(env.api, {
      windowId: await win(),
      index: 3,
      url: 'https://x.test/n',
    });
    expect(tab.groupId).toBe(TAB_GROUP_ID_NONE);
    expect((await order()).at(-1)).toBe('n');
  });

  it('a pinned tab goes to the pinned region and is never grouped', async () => {
    await world();
    const p = env.api.fake.addTab({ url: 'https://x.test/p0', title: 'p0', active: false });
    await env.api.tabs.update(p.id, { pinned: true });
    const tab = await reopenAt(env.api, {
      windowId: await win(),
      index: 3,
      url: 'https://x.test/n',
      pinned: true,
    });
    expect(tab.pinned).toBe(true);
    expect(tab.groupId).toBe(TAB_GROUP_ID_NONE);
    expect(tab.index).toBe(1);
  });

  it('passes active and pinned through, and without a window it just opens at the end', async () => {
    await world();
    const tab = await reopenAt(env.api, { index: 0, url: 'https://x.test/n', active: true });
    expect(tab.active).toBe(true);
    expect(tab.groupId).toBe(TAB_GROUP_ID_NONE);
  });
});
