import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DisplayInfo, Rect, Tab } from '../../platform/chrome-api';
import { type Env, makeEnv } from '../../test-support/env';
import { runLayoutCommand } from './commands';
import { mergeWindows } from './merge';
import { splitIdOf } from './panes';
import { displayOf, MIN_WIDTH, restorePlaces, slotsFor, tileWindows } from './tile';
import { registerLayoutUndo } from './undo';

let e: Env;
let home: number;
beforeEach(async () => {
  e = makeEnv();
  e.api.fake.setCreateSplit('ok');
  e.api.fake.enableSplitView(true);
  home = ((await e.api.windows.getAll())[0] as { id: number }).id;
});
afterEach(() => e.close());

const url = (n: string) => `https://${n}.example/`;
const add = (n: string, windowId: number, pinned = false) =>
  e.api.fake.addTab({ url: url(n), title: n, windowId, pinned, active: false });
const screen = (id: string, area: Rect, isPrimary = false): DisplayInfo => ({
  id,
  isPrimary,
  bounds: area,
  workArea: area,
});
const rect = async (id: number) => {
  const w = await e.api.windows.get(id);
  return [w.left, w.top, w.width, w.height];
};
const inside = (r: Rect, a: Rect) =>
  r.left >= a.left &&
  r.top >= a.top &&
  r.left + r.width <= a.left + a.width &&
  r.top + r.height <= a.top + a.height;

describe('the geometry', () => {
  const layouts = ['halves', 'main-side', 'quarters', 'left', 'right'] as const;
  const areas: Rect[] = [
    { left: 0, top: 25, width: 1440, height: 875 },
    { left: -2560, top: -400, width: 2560, height: 1440 },
    { left: 1440, top: 0, width: 1919, height: 1079 },
    { left: 0, top: 0, width: 800, height: 600 },
    { left: -400, top: 10, width: 400, height: 280 },
  ];

  it('keeps every slot inside the work area, on any screen', () => {
    for (const area of areas)
      for (const layout of layouts)
        for (const slot of slotsFor(layout, area)) {
          expect(inside(slot, area), `${layout} on ${JSON.stringify(area)}`).toBe(true);
          expect(slot.width).toBeGreaterThanOrEqual(Math.min(MIN_WIDTH, area.width));
        }
  });

  it('splits a large screen exactly', () => {
    const area = { left: -2560, top: 0, width: 2561, height: 1401 };
    expect(slotsFor('halves', area).map((r) => [r.left, r.width])).toEqual([
      [-2560, 1280],
      [-1280, 1281],
    ]);
    expect(slotsFor('quarters', area).map((r) => [r.left, r.top, r.height])).toEqual([
      [-2560, 0, 700],
      [-2560, 700, 701],
      [-1280, 0, 700],
      [-1280, 700, 701],
    ]);
  });

  it('picks the screen most of the window is on, else the primary', () => {
    const displays = [
      screen('1', { left: 0, top: 0, width: 1440, height: 900 }, true),
      screen('2', { left: -1920, top: 0, width: 1920, height: 1080 }),
    ];
    const at = (left: number) =>
      displayOf(displays, { id: 1, focused: true, left, top: 0, width: 800, height: 600 })?.id;
    expect(at(-700)).toBe('2');
    expect(at(-100)).toBe('1');
    expect(at(9000)).toBe('1');
  });
});

describe('tiling windows', () => {
  it('uses the current window screen, with negative coordinates', async () => {
    e.api.fake.setDisplays([
      screen('1', { left: 0, top: 0, width: 1440, height: 900 }, true),
      screen('2', { left: -1920, top: -200, width: 1920, height: 1080 }),
    ]);
    await e.api.windows.update(home, { left: -1500, top: 0 });
    const other = await e.api.windows.create({ focused: false });
    await tileWindows(e.api, home, 'halves');
    expect(await rect(home)).toEqual([-1920, -200, 960, 1080]);
    expect(await rect(other.id)).toEqual([-960, -200, 960, 1080]);
  });

  it('takes windows on the same screen first, visible before minimised', async () => {
    e.api.fake.setDisplays([
      screen('1', { left: 0, top: 0, width: 1440, height: 900 }, true),
      screen('2', { left: 1440, top: 0, width: 1440, height: 900 }),
    ]);
    const away = await e.api.windows.create({ focused: false });
    await e.api.windows.update(away.id, { left: 1600 });
    const hidden = await e.api.windows.create({ focused: false });
    await e.api.windows.update(hidden.id, { state: 'minimized' });
    const near = await e.api.windows.create({ focused: false });
    await tileWindows(e.api, home, 'halves');
    expect(await rect(near.id)).toEqual([720, 0, 720, 900]);
  });

  it('restores full-screen and minimised windows, and Undo puts bounds and state back', async () => {
    await e.api.windows.update(home, { left: 7, top: 8, width: 900, height: 600 });
    await e.api.windows.update(home, { state: 'fullscreen' });
    const other = await e.api.windows.create({ focused: false });
    await e.api.windows.update(other.id, { state: 'minimized' });
    const tab = (await e.api.tabs.query({ windowId: home }))[0] as Tab;
    const deps = { api: e.api, locks: e.locks };
    expect(await runLayoutCommand('tile-halves', deps, tab)).toMatch(/Tiled 2 windows/);
    expect((await e.api.windows.get(home)).state).toBe('normal');
    expect((await e.api.windows.get(other.id)).state).toBe('normal');
    expect(await runLayoutCommand('undo-layout', deps, tab)).toBe('Put 2 windows back.');
    expect((await e.api.windows.get(home)).state).toBe('fullscreen');
    expect((await e.api.windows.get(other.id)).state).toBe('minimized');
    expect(await rect(home)).toEqual([7, 8, 900, 600]);
    expect(await runLayoutCommand('undo-layout', deps, tab)).toMatch(/No tiling/);
  });

  it('puts the windows back when Chrome refuses one of them', async () => {
    await e.api.windows.update(home, { left: 7, width: 900 });
    await e.api.windows.create({ focused: false });
    const before = await rect(home);
    e.api.fake.failNext('windows.update', 'off screen', { skip: 1 });
    expect(await tileWindows(e.api, home, 'halves')).toMatchObject({ status: 'failed' });
    expect(await rect(home)).toEqual(before);
  });

  it('needs two windows for a shared layout, but not for a half', async () => {
    expect((await tileWindows(e.api, home, 'quarters')).status).toBe('refused');
    expect((await tileWindows(e.api, home, 'right')).status).toBe('done');
    expect(await rect(home)).toEqual([720, 25, 720, 875]);
  });

  it('leaves private and popup windows alone', async () => {
    const popup = e.api.fake.addWindow({ type: 'popup', focused: false });
    const secret = await e.api.windows.create({ url: url('s'), focused: false });
    for (const t of await e.api.tabs.query({ windowId: secret.id })) {
      e.api.fake.setIncognito(t.id, true);
    }
    expect((await tileWindows(e.api, home, 'halves')).status).toBe('refused');
    expect((await tileWindows(e.api, popup.id, 'left')).status).toBe('refused');
  });
});

/** Every open tab as `url pinned group-title`, grouped by window. */
async function shape() {
  const groups = new Map((await e.api.tabGroups.query({})).map((g) => [g.id, g]));
  const out = new Map<number, string[]>();
  for (const t of (await e.api.tabs.query({ includePrivate: true })).sort(
    (a, b) => a.index - b.index
  )) {
    const g = groups.get(t.groupId ?? -1);
    const split = splitIdOf(t) === undefined ? '' : ' split';
    const line = `${t.url} ${t.pinned ? 'P' : ''} ${g ? `${g.title}:${g.color}:${g.collapsed}` : ''}${split}`;
    out.set(t.windowId, [...(out.get(t.windowId) ?? []), line]);
  }
  return [...out.values()].map((v) => v.join('|')).sort();
}
const tabIds = async () =>
  (await e.api.tabs.query({ includePrivate: true })).map((t) => t.id).sort();

async function twoWindows() {
  add('h1', home);
  const w = await e.api.windows.create({ url: url('first'), focused: false });
  add('pin', w.id, true);
  const g1 = add('g1', w.id);
  const g2 = add('g2', w.id);
  const s1 = add('s1', w.id);
  const s2 = add('s2', w.id);
  const gid = await e.api.tabs.group({
    tabIds: [g1.id, g2.id],
    createProperties: { windowId: w.id },
  });
  const group = await e.api.tabGroups.update(gid, {
    title: 'work',
    color: 'red',
    collapsed: true,
  });
  await e.api.tabs.createSplit?.([s1.id, s2.id]);
  e.api.fake.clearLog();
  return { other: w.id, group, g1, s1 };
}

describe('merge windows', () => {
  it('keeps groups, pinned tabs and splits, closes no tab, and Undo restores', async () => {
    const t = await twoWindows();
    const before = await shape();
    const ids = await tabIds();
    const r = await mergeWindows(e.api, home);
    expect(r.status).toBe('done');
    expect(await tabIds()).toEqual(ids);
    expect(await e.api.windows.getAll()).toHaveLength(1);
    const merged = (await shape())[0] as string;
    expect(merged.startsWith(`${url('pin')} P`)).toBe(true);
    expect(merged).toContain(`${url('g1')}  work:red:true|${url('g2')}  work:red:true`);
    expect(merged).toContain(`${url('s1')}   split|${url('s2')}   split`);
    expect(e.api.fake.ops()).not.toContain('tabs.remove');
    expect(e.api.fake.ops()).not.toContain('windows.remove');

    const { unmerge } = await import('./merge');
    expect(await unmerge(e.api, r.undo as never)).toMatchObject({ complete: true });
    expect(await shape()).toEqual(before);
    expect(await tabIds()).toEqual(ids);
    expect(t.other).toBeGreaterThan(0);
  });

  it('leaves shared groups and private windows where they are', async () => {
    const t = await twoWindows();
    e.api.fake.setGroupShared(t.group.id, true);
    const secret = await e.api.windows.create({ url: url('secret'), focused: false });
    const [hidden] = await e.api.tabs.query({ windowId: secret.id });
    e.api.fake.setIncognito((hidden as Tab).id, true);
    const r = await mergeWindows(e.api, home);
    expect(r.summary).toMatch(/shared groups stayed/);
    expect((await e.api.tabs.get(t.g1.id)).windowId).toBe(t.other);
    expect((await e.api.tabs.get((hidden as Tab).id)).windowId).toBe(secret.id);
  });

  it('leaves a window with a split alone when splits cannot be remade', async () => {
    const t = await twoWindows();
    e.api.fake.setCreateSplit('absent');
    const r = await mergeWindows(e.api, home);
    expect(r).toMatchObject({ status: 'refused', summary: expect.stringMatching(/split view/) });
    expect((await e.api.tabs.get(t.s1.id)).windowId).toBe(t.other);
  });

  it.each(['tabs.move', 'tabGroups.move'] as const)('is undone when %s fails', async (step) => {
    await twoWindows();
    const before = await shape();
    const ids = await tabIds();
    e.api.fake.failNext(step);
    expect((await mergeWindows(e.api, home)).status).toBe('failed');
    expect(await shape()).toEqual(before);
    expect(await tabIds()).toEqual(ids);
  });

  it('does not drag back a tab the person has moved on since', async () => {
    const t = await twoWindows();
    const r = await mergeWindows(e.api, home);
    const third = await e.api.windows.create({ tabId: t.s1.id, focused: false });
    const { unmerge } = await import('./merge');
    await unmerge(e.api, r.undo as never);
    expect((await e.api.tabs.get(t.s1.id)).windowId).toBe(third.id);
  });
});

describe('merge Undo leaves alone what is no longer its to move', () => {
  async function merged() {
    const t = await twoWindows();
    const r = await mergeWindows(e.api, home);
    const tab = async (n: string) =>
      (await e.api.tabs.query({ includePrivate: true })).find(
        (x) => (x.url || x.pendingUrl) === url(n)
      ) as Tab;
    const at = async (n: string) => (await tab(n)).windowId;
    const undo = async () => (await import('./merge')).unmerge(e.api, r.undo as never);
    return { ...t, tab, at, undo };
  }

  it('a tab now in a shared group stays, is counted, and the group stays', async () => {
    const m = await merged();
    const loose = await m.tab('first');
    const gid = e.api.fake.addGroup([loose.id, (await m.tab('h1')).id], { shared: true }).id;
    expect(await m.undo()).toMatchObject({ complete: false, left: 1 });
    expect(await m.at('first')).toBe(home);
    expect((await m.tab('first')).groupId).toBe(gid);
    expect(await m.at('g1')).not.toBe(home);
  });

  it('a merged group that became shared is not moved', async () => {
    const m = await merged();
    e.api.fake.setGroupShared(m.group.id, true);
    expect(await m.undo()).toMatchObject({ left: 2 });
    expect((await e.api.tabGroups.get(m.group.id)).windowId).toBe(home);
  });

  it('nothing moves when the groups cannot be read', async () => {
    const m = await merged();
    e.api.fake.failNext('tabGroups.query');
    expect(await m.undo()).toMatchObject({ tabs: 0, complete: false, left: 6 });
    expect(await m.at('first')).toBe(home);
  });

  it('a private tab stays', async () => {
    const m = await merged();
    e.api.fake.setIncognito((await m.tab('first')).id, true);
    expect(await m.undo()).toMatchObject({ left: 1 });
    expect(await m.at('first')).toBe(home);
  });

  it('a tab regrouped or pinned by hand stays', async () => {
    const m = await merged();
    const first = await m.tab('first');
    const mine = await e.api.tabs.group({
      tabIds: first.id,
      createProperties: { windowId: home },
    });
    await e.api.tabs.update((await m.tab('s1')).id, { pinned: true });
    expect((await m.undo()).left).toBeGreaterThanOrEqual(2);
    expect((await m.tab('first')).groupId).toBe(mine);
    expect(await m.at('first')).toBe(home);
    expect(await m.at('s1')).toBe(home);
  });

  const inHome = async () =>
    (await e.api.tabs.query({ windowId: home })).sort((a, b) => a.index - b.index);

  it('a tab reordered by hand stays, and the rest go back', async () => {
    const m = await merged();
    const first = await m.tab('first');
    await e.api.tabs.move(first.id, { index: -1 });
    const where = (await m.tab('first')).index;
    expect(await m.undo()).toMatchObject({ tabs: 5, left: 1, complete: false });
    expect(await m.at('first')).toBe(home);
    expect((await m.tab('first')).index).toBeLessThanOrEqual(where);
    expect(await m.at('g1')).not.toBe(home);
    expect(await m.at('pin')).not.toBe(home);
  });

  it('two neighbours swapped by hand both stay: either could be the one that was dragged', async () => {
    const t = await twoWindows();
    const a = add('last1', t.other);
    const b = add('last2', t.other);
    const r = await mergeWindows(e.api, home);
    await e.api.tabs.move(b.id, { index: (await e.api.tabs.get(a.id)).index });
    const { unmerge } = await import('./merge');
    expect(await unmerge(e.api, r.undo as never)).toMatchObject({ left: 2 });
    expect((await e.api.tabs.get(a.id)).windowId).toBe(home);
    expect((await e.api.tabs.get(b.id)).windowId).toBe(home);
  });

  it('closing and opening other tabs is not reordering', async () => {
    const m = await merged();
    await e.api.tabs.remove((await m.tab('first')).id);
    await e.api.tabs.create({ url: url('new'), windowId: home, index: 1, active: false });
    expect(await m.undo()).toMatchObject({ tabs: 5, left: 0, complete: true });
  });

  it('a tab of this window dragged in among the merged ones costs only itself', async () => {
    const m = await merged();
    await e.api.tabs.move((await m.tab('h1')).id, { index: -1 });
    expect(await m.undo()).toMatchObject({ tabs: 6, left: 0, complete: true });
    expect((await inHome()).map((x) => x.url)).toContain(url('h1'));
  });

  it('a tab already moved back by hand is not reordered', async () => {
    const m = await merged();
    const first = await m.tab('first');
    await e.api.tabs.move(first.id, { windowId: home, index: -1 });
    const w = await e.api.windows.create({ tabId: first.id, focused: false });
    expect(await m.undo()).toMatchObject({ left: 1 });
    expect(await m.at('first')).toBe(w.id);
  });

  it('a tab moved back to its old window by hand is left where it was put', async () => {
    const t = await twoWindows();
    // A shared group stays behind, so the old window survives the merge.
    e.api.fake.setGroupShared(t.group.id, true);
    const r = await mergeWindows(e.api, home);
    const at = async () => (await e.api.tabs.get(t.s1.id)).index;
    await e.api.tabs.move(t.s1.id, { windowId: t.other, index: 0 });
    const was = await at();
    const { unmerge } = await import('./merge');
    // s2 was its partner; the move ended that split.
    expect(await unmerge(e.api, r.undo as never)).toMatchObject({ left: 1 });
    expect((await e.api.tabs.get(t.s1.id)).windowId).toBe(t.other);
    expect(await at()).toBeLessThanOrEqual(was + 1);
  });

  it('a tab the person added to a moved group stays where they put it', async () => {
    const m = await merged();
    const h1 = await m.tab('h1');
    await e.api.tabs.group({ tabIds: h1.id, groupId: m.group.id });
    await m.undo();
    expect(await m.at('h1')).toBe(home);
    const g1 = await m.tab('g1');
    expect(g1.windowId).not.toBe(home);
    expect((await m.tab('g2')).groupId).toBe(g1.groupId);
    expect((await e.api.tabGroups.get(g1.groupId as number)).title).toBe('work');
  });

  it('a split made by hand with a merged tab is not broken', async () => {
    const m = await merged();
    const h1 = await m.tab('h1');
    const first = await m.tab('first');
    await e.api.tabs.move(first.id, { index: h1.index + 1 });
    await e.api.tabs.createSplit?.([h1.id, first.id]);
    await m.undo();
    expect(await m.at('first')).toBe(home);
    expect(splitIdOf(await m.tab('first'))).toBeDefined();
  });

  it('says how many stayed', async () => {
    await twoWindows();
    await runLayoutCommand('merge-windows', e, { id: 0, windowId: home });
    const first = (await e.api.tabs.query({})).find(
      (x) => (x.url || x.pendingUrl) === url('first')
    ) as Tab;
    e.api.fake.setIncognito(first.id, true);
    const said = await runLayoutCommand('undo-layout', e, { id: 0, windowId: home });
    expect(said).toMatch(/1 stayed where it is/);
  });

  it('finds tabs again that Chrome gave new ids when they were suspended', async () => {
    await twoWindows();
    const stop = registerLayoutUndo(e.api);
    await runLayoutCommand('merge-windows', e, { id: 0, windowId: home });
    const by = async (n: string) =>
      (await e.api.tabs.query({})).find((x) => (x.url || x.pendingUrl) === url(n)) as Tab;
    // All at once, as low power does it: no rename may overwrite another.
    for (const tab of [await by('first'), await by('g1'), await by('s2')]) {
      e.api.fake.replaceTab(tab.id);
    }
    const said = await runLayoutCommand('undo-layout', e, { id: 0, windowId: home });
    expect(said).toBe('Moved 6 tabs back to their windows.');
    const theirs = (await by('s1')).windowId;
    expect(theirs).not.toBe(home);
    for (const n of ['first', 'g1', 's2']) expect((await by(n)).windowId).toBe(theirs);
    expect((await by('s2')).splitViewId).toBe((await by('s1')).splitViewId);
    expect(splitIdOf(await by('s1'))).toBeDefined();
    stop();
  });

  it('counts a tab it cannot put back because it is gone', async () => {
    await twoWindows();
    await runLayoutCommand('merge-windows', e, { id: 0, windowId: home });
    const tabs = await e.api.tabs.query({});
    await e.api.tabs.remove((tabs.find((x) => (x.url || x.pendingUrl) === url('first')) as Tab).id);
    const said = await runLayoutCommand('undo-layout', e, { id: 0, windowId: home });
    expect(said).toBe('Moved 5 tabs back to their windows. 1 is no longer open.');
  });

  it('counts the tabs left behind by a window that could not be put back', async () => {
    await twoWindows();
    await runLayoutCommand('merge-windows', e, { id: 0, windowId: home });
    e.api.fake.failNext('windows.create');
    const said = await runLayoutCommand('undo-layout', e, { id: 0, windowId: home });
    expect(said).toBe(
      'Moved 0 tabs back to their windows. 6 could not be moved and are still in this one.'
    );
  });

  it('a merge that fails after moving a pinned tab still puts it back', async () => {
    await twoWindows();
    const before = await shape();
    e.api.fake.failNext('tabs.update');
    expect((await mergeWindows(e.api, home)).status).toBe('failed');
    expect(await shape()).toEqual(before);
  });

  it('a failed merge re-pins a tab that lost its pin on the way', async () => {
    await twoWindows();
    const before = await shape();
    const pin = (await e.api.tabs.query({ pinned: true }))[0] as Tab;
    e.api.fake.beforeCall('tabGroups.move', () => {
      void e.api.tabs.update(pin.id, { pinned: false });
    });
    e.api.fake.failNext('tabGroups.move');
    expect((await mergeWindows(e.api, home)).status).toBe('failed');
    expect(await shape()).toEqual(before);
  });
});

describe('putting a window back', () => {
  it('brings a place Chrome refuses onto the screen', async () => {
    const gone = {
      id: home,
      state: 'normal' as const,
      left: -4000,
      top: 0,
      width: 800,
      height: 600,
    };
    e.api.fake.failNext('windows.update', 'mostly off screen');
    expect(await restorePlaces(e.api, [gone])).toBe(1);
    expect(await rect(home)).toEqual([0, 25, 800, 600]);
  });
});
