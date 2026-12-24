import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import { type Env, makeEnv } from '../../test-support/env';
import { splitIdOf } from './panes';
import { openBeside, replacePane, splitRefusal, swapPanes } from './split';

let e: Env;
/** The window the person is in. */
let home: number;
beforeEach(async () => {
  e = makeEnv();
  home = ((await e.api.windows.getAll())[0] as { id: number }).id;
  e.api.fake.setCreateSplit('ok');
  e.api.fake.enableSplitView(true);
});
afterEach(() => e.close());

const url = (n: string) => `https://${n}.example/`;
const add = (n: string, props: { windowId?: number; active?: boolean; pinned?: boolean } = {}) =>
  e.api.fake.addTab({ url: url(n), title: n, active: false, ...props });
const get = (t: Tab) => e.api.tabs.get(t.id);
const ids = async () => (await e.api.tabs.query({ includePrivate: true })).map((t) => t.id).sort();
/** Where every tab is, as `window:index:group`. */
const layout = async () =>
  (await e.api.tabs.query({ includePrivate: true }))
    .map((t) => `${t.url}@${t.windowId}:${t.index}:${t.groupId ?? TAB_GROUP_ID_NONE}`)
    .sort();
/** The panes of `tab`'s split, left first, or none. */
const panes = async (tab: Tab) => {
  const split = splitIdOf(await get(tab));
  return split === undefined
    ? []
    : (await e.api.tabs.query({}))
        .filter((t) => splitIdOf(t) === split)
        .sort((a, b) => a.index - b.index)
        .map((t) => t.id);
};
const removals = () =>
  e.api.fake.ops().filter((o) => o === 'tabs.remove' || o === 'windows.remove');

describe('open beside', () => {
  it('puts an open tab next to the current one and splits the two', async () => {
    const far = add('far');
    const current = add('current', { active: true });
    add('after');
    const before = await ids();
    const r = await openBeside(e, current.id, { tabId: far.id });
    expect(r.status).toBe('done');
    expect(await panes(current)).toEqual([current.id, far.id]);
    expect(await ids()).toEqual(before);
    expect(removals()).toEqual([]);
  });

  it('opens a page as the other pane in one call', async () => {
    const current = add('current', { active: true });
    const r = await openBeside(e, current.id, { url: url('new') });
    expect(await panes(current)).toEqual([current.id, r.tabId]);
    expect(e.api.fake.ops()).not.toContain('tabs.createSplit');
  });

  it('takes a tab from another window, and into the current group', async () => {
    const other = await e.api.windows.create({ url: url('other') });
    const [far] = await e.api.tabs.query({ windowId: other.id });
    const current = add('current', { windowId: home, active: true });
    const group = e.api.fake.addGroup([current.id], { title: 'g' });
    const r = await openBeside(e, current.id, { tabId: (far as Tab).id });
    expect(r.status).toBe('done');
    expect((await get(far as Tab)).groupId).toBe(group.id);
    expect(await panes(current)).toHaveLength(2);
  });

  it.each([
    ['pinned', (t: Tab) => e.api.tabs.update(t.id, { pinned: true }), /Pinned/],
    ['shared', (t: Tab) => e.api.fake.addGroup([t.id], { shared: true }), /shared tab group/],
    ['private', (t: Tab) => e.api.fake.setIncognito(t.id, true), /Private-window/],
    [
      'in another group',
      (t: Tab) => e.api.fake.addGroup([t.id], { title: 'x' }),
      /another tab group/,
    ],
  ])('refuses a %s target and moves nothing', async (_name, make, reason) => {
    const target = add('target');
    add('between');
    const current = add('current', { active: true });
    await make(target);
    const before = await layout();
    const r = await openBeside(e, current.id, { tabId: target.id });
    expect(r).toMatchObject({ status: 'refused', summary: expect.stringMatching(reason) });
    expect(await layout()).toEqual(before);
    expect(e.api.fake.ops()).not.toContain('tabs.move');
  });

  it.each([
    ['pinned', (t: Tab) => e.api.tabs.update(t.id, { pinned: true })],
    ['shared', (t: Tab) => e.api.fake.addGroup([t.id], { shared: true })],
    ['private', (t: Tab) => e.api.fake.setIncognito(t.id, true)],
  ])('refuses when the current tab is %s', async (_name, make) => {
    const current = add('current', { active: true });
    await make(current);
    const r = await openBeside(e, current.id, { url: url('new') });
    expect(r.status).toBe('refused');
    expect(e.api.fake.ops()).not.toContain('tabs.create');
  });

  it('refuses when the tab groups cannot be read', async () => {
    const current = add('current', { active: true });
    e.api.fake.failNext('tabGroups.query');
    expect(await splitRefusal(e.api, await get(current))).toMatch(/Could not check/);
  });

  it('refuses the current tab itself, a split target and a current tab already split', async () => {
    const [a, b, c] = [add('a', { active: true }), add('b'), add('c')];
    expect((await openBeside(e, a.id, { tabId: a.id })).status).toBe('refused');
    await e.api.tabs.createSplit?.([b.id, c.id]);
    expect((await openBeside(e, a.id, { tabId: b.id })).status).toBe('refused');
    expect((await openBeside(e, b.id, { tabId: a.id })).status).toBe('refused');
  });

  it('puts the tab back where it was when Chrome will not split', async () => {
    const other = await e.api.windows.create({ url: url('stay') });
    const far = add('far', { windowId: other.id });
    const current = add('current', { windowId: home, active: true });
    const before = await layout();
    e.api.fake.failNext('tabs.createSplit');
    const r = await openBeside(e, current.id, { tabId: far.id });
    expect(r.status).toBe('failed');
    expect(await layout()).toEqual(before);
    expect(removals()).toEqual([]);
  });

  it('gives a tab a window again when its old one closed with the move', async () => {
    const other = await e.api.windows.create({ url: url('alone') });
    const [alone] = await e.api.tabs.query({ windowId: other.id });
    const current = add('current', { windowId: home, active: true });
    e.api.fake.failNext('tabs.createSplit');
    await openBeside(e, current.id, { tabId: (alone as Tab).id });
    const back = await get(alone as Tab);
    expect(back.windowId).not.toBe((await get(current)).windowId);
    expect(await e.api.tabs.query({ windowId: back.windowId })).toHaveLength(1);
  });

  it('opens nothing when the page cannot be opened as a pane', async () => {
    const current = add('current', { active: true });
    const before = await layout();
    e.api.fake.failNext('tabs.create');
    expect((await openBeside(e, current.id, { url: url('new') })).status).toBe('failed');
    expect(await layout()).toEqual(before);
  });
});

describe('open beside without split support (two windows)', () => {
  beforeEach(() => e.api.fake.setCreateSplit('absent'));

  it('moves an open tab to its own window and tiles the two in halves', async () => {
    const target = add('target');
    const current = add('current', { active: true });
    const before = await ids();
    const r = await openBeside(e, current.id, { tabId: target.id });
    expect(r.status).toBe('windows');
    const [a, b] = [await get(current), await get(target)];
    expect(a.windowId).not.toBe(b.windowId);
    const [left, right] = [
      await e.api.windows.get(a.windowId),
      await e.api.windows.get(b.windowId),
    ];
    expect([left.left, left.width, right.left, right.width]).toEqual([0, 720, 720, 720]);
    expect(await ids()).toEqual(before);
  });

  it('refuses a pinned or private tab here too', async () => {
    const target = add('target', { pinned: true });
    const current = add('current', { active: true });
    expect((await openBeside(e, current.id, { tabId: target.id })).status).toBe('refused');
  });

  it('puts both windows back when Chrome refuses to place them', async () => {
    const target = add('target');
    const current = add('current', { active: true });
    const was = await e.api.windows.get(current.windowId);
    e.api.fake.failNext('windows.update', 'off screen', { skip: 1 });
    const r = await openBeside(e, current.id, { tabId: target.id });
    expect(r.summary).toMatch(/would not place/);
    const now = await e.api.windows.get(current.windowId);
    expect([now.left, now.width]).toEqual([was.left, was.width]);
  });

  it('does not take a tab out of the group the two share', async () => {
    const target = add('target');
    const current = add('current', { active: true });
    const group = e.api.fake.addGroup([target.id, current.id], { title: 'g' });
    const r = await openBeside(e, current.id, { tabId: target.id });
    expect(r).toMatchObject({ status: 'refused', summary: expect.stringMatching(/tab group/) });
    expect((await get(target)).groupId).toBe(group.id);
    expect((await get(target)).windowId).toBe(current.windowId);
  });

  it('puts the tab back when the two cannot be placed', async () => {
    const target = add('target');
    const current = add('current', { active: true });
    const was = await layout();
    e.api.fake.failNext('windows.update', 'off screen', { skip: 1 });
    expect((await openBeside(e, current.id, { tabId: target.id })).status).toBe('failed');
    expect(await layout()).toEqual(was);
  });

  it('cannot replace or swap', async () => {
    const current = add('current', { active: true });
    expect((await swapPanes(e, current.id)).status).toBe('refused');
    expect((await replacePane(e, current.id, { url: url('x') })).status).toBe('refused');
  });
});

/** Two split tabs (current on the left) with a tab on each side. */
async function pair() {
  const before = add('before');
  const left = add('left', { active: true });
  const right = add('right');
  const spare = add('spare');
  await e.api.tabs.createSplit?.([left.id, right.id]);
  e.api.fake.clearLog();
  return { before, left, right, spare };
}

describe('replace the other pane', () => {
  it.each([
    'left',
    'right',
  ] as const)('keeps the old page open, current on the %s', async (side) => {
    const p = await pair();
    const current = side === 'left' ? p.left : p.right;
    const old = side === 'left' ? p.right : p.left;
    const before = await ids();
    const r = await replacePane(e, current.id, { tabId: p.spare.id });
    expect(r.status).toBe('done');
    expect(await panes(current)).toEqual(
      side === 'left' ? [current.id, p.spare.id] : [p.spare.id, current.id]
    );
    expect(splitIdOf(await get(old))).toBeUndefined();
    expect(await ids()).toEqual(before);
    expect(removals()).toEqual([]);
  });

  it.each([
    'left',
    'right',
  ] as const)('opens a page on the other side, current %s', async (side) => {
    const p = await pair();
    const current = side === 'left' ? p.left : p.right;
    const r = await replacePane(e, current.id, { url: url('new') });
    expect(await panes(current)).toEqual(
      side === 'left' ? [current.id, r.tabId] : [r.tabId, current.id]
    );
  });

  it.each([
    'tabs.move',
    'tabs.createSplit',
  ] as const)('puts the old pair back when %s fails', async (step) => {
    const p = await pair();
    const before = await layout();
    e.api.fake.failNext(step);
    const r = await replacePane(e, p.left.id, { tabId: p.before.id });
    expect(r).toMatchObject({ status: 'failed', summary: expect.stringMatching(/put back/) });
    expect(await layout()).toEqual(before);
    expect(await panes(p.left)).toEqual([p.left.id, p.right.id]);
  });

  it('puts the old pair back when the new page cannot be opened', async () => {
    const p = await pair();
    e.api.fake.failNext('tabs.create');
    await replacePane(e, p.left.id, { url: url('new') });
    expect(await panes(p.left)).toEqual([p.left.id, p.right.id]);
  });

  it('moves nothing when the split cannot be undone', async () => {
    const p = await pair();
    const before = await layout();
    e.api.fake.failNext('tabs.unsplit');
    expect((await replacePane(e, p.left.id, { tabId: p.spare.id })).status).toBe('failed');
    expect(await layout()).toEqual(before);
    expect(await panes(p.left)).toHaveLength(2);
  });

  it('refuses a pinned target, and a current tab that is not split', async () => {
    const p = await pair();
    await e.api.tabs.update(p.spare.id, { pinned: true });
    expect((await replacePane(e, p.left.id, { tabId: p.spare.id })).status).toBe('refused');
    expect((await replacePane(e, p.before.id, { url: url('n') })).status).toBe('refused');
    expect(await panes(p.left)).toHaveLength(2);
  });

  it('refuses when the pair is in a shared group', async () => {
    const p = await pair();
    e.api.fake.addGroup([p.left.id, p.right.id], { shared: true });
    expect((await replacePane(e, p.left.id, { url: url('n') })).status).toBe('refused');
    expect((await swapPanes(e, p.left.id)).status).toBe('refused');
    expect(e.api.fake.ops()).not.toContain('tabs.unsplit');
  });
});

describe('swap sides', () => {
  it('swaps the two panes, inside their group', async () => {
    const p = await pair();
    await e.api.tabs.unsplit?.(splitIdOf(await get(p.left)) as number);
    const group = e.api.fake.addGroup([p.left.id, p.right.id], { title: 'g' });
    await e.api.tabs.createSplit?.([p.left.id, p.right.id]);
    expect((await swapPanes(e, p.left.id)).status).toBe('done');
    expect(await panes(p.left)).toEqual([p.right.id, p.left.id]);
    expect((await get(p.right)).groupId).toBe(group.id);
    expect(removals()).toEqual([]);
  });

  it.each(['tabs.move', 'tabs.createSplit'] as const)('is undone when %s fails', async (step) => {
    const p = await pair();
    const before = await layout();
    e.api.fake.failNext(step);
    expect((await swapPanes(e, p.left.id)).status).toBe('failed');
    expect(await layout()).toEqual(before);
    expect(await panes(p.left)).toEqual([p.left.id, p.right.id]);
  });
});

describe('what a replaced pane is reported as', () => {
  it('names the tab that was put there and the one still open', async () => {
    const current = add('current', { active: true });
    const old = add('old');
    const next = add('next');
    await openBeside(e, current.id, { tabId: old.id });
    const r = await replacePane(e, current.id, { tabId: next.id });
    expect(r.summary).toBe('Put "next" in the other pane. "old" is still open as a tab.');
  });

  it('names a newly opened page by its saved title, cut to a readable length', async () => {
    const current = add('current', { active: true });
    const old = add('old');
    await openBeside(e, current.id, { tabId: old.id });
    const r = await replacePane(e, current.id, { url: url('new'), title: 'T'.repeat(80) });
    expect(r.summary).toBe(
      `Put "${'T'.repeat(59)}…" in the other pane. "old" is still open as a tab.`
    );
  });
});
