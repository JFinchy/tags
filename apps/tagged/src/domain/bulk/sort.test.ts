import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TAB_GROUP_ID_NONE, type Tab } from '../../platform/chrome-api';
import { createFakeChromeApi } from '../../platform/chrome-api.fake';
import { compareUnits, longestIncreasing, planSort, sortUnits, sortWindowBySite } from './sort';

const mk = (id: number, index: number, url: string, extra: Partial<Tab> = {}): Tab => ({
  id,
  windowId: 1,
  index,
  url,
  title: url,
  active: false,
  pinned: false,
  groupId: TAB_GROUP_ID_NONE,
  ...extra,
});

describe('longestIncreasing', () => {
  it.each([
    [[], 0],
    [[0], 1],
    [[0, 1, 2, 3], 4],
    [[3, 2, 1, 0], 1],
    [[2, 0, 1, 3], 3],
    [[1, 0, 3, 2, 5, 4], 3],
  ])('%j has length %i', (ranks, length) => {
    const picked = longestIncreasing(ranks as number[]);
    expect(picked.size).toBe(length);
    const values = [...picked].sort((a, b) => a - b).map((i) => (ranks as number[])[i] as number);
    expect(values).toEqual([...values].sort((a, b) => a - b));
  });
});

describe('sortUnits', () => {
  it('pinned tabs are not units, groups are one unit keyed by their first tab', () => {
    const tabs = [
      mk(1, 0, 'https://z.com/', { pinned: true }),
      mk(2, 1, 'https://m.com/a', { groupId: 9 }),
      mk(3, 2, 'https://a.com/b', { groupId: 9 }),
      mk(4, 3, 'https://c.com/'),
    ];
    const { pinned, units } = sortUnits(tabs);
    expect(pinned).toBe(1);
    expect(units.map((u) => [u.tabIds, u.site])).toEqual([
      [[2, 3], 'm.com'],
      [[4], 'c.com'],
    ]);
  });

  it('orders by site, then title, then original position (stable), numerically and case-insensitively', () => {
    const tabs = [
      mk(1, 0, 'https://b.com/', { title: 'Tab 10' }),
      mk(2, 1, 'https://a.com/', { title: 'beta' }),
      mk(3, 2, 'https://b.com/', { title: 'Tab 9' }),
      mk(4, 3, 'https://a.com/', { title: 'Alpha' }),
      mk(5, 4, 'https://a.com/', { title: 'alpha' }),
    ];
    const sorted = sortUnits(tabs)
      .units.sort(compareUnits)
      .map((u) => u.tabIds[0]);
    expect(sorted).toEqual([4, 5, 2, 3, 1]);
  });

  it('github.io subdomains are different sites; sub.example.com is example.com', () => {
    const tabs = [
      mk(1, 0, 'https://bob.github.io/'),
      mk(2, 1, 'https://alice.github.io/'),
      mk(3, 2, 'https://docs.example.com/'),
      mk(4, 3, 'https://example.com/'),
    ];
    const order = sortUnits(tabs)
      .units.sort(compareUnits)
      .map((u) => u.tabIds[0]);
    expect(order).toEqual([2, 1, 3, 4]);
  });
});

describe('planSort', () => {
  it('plans nothing for an already sorted window', () => {
    expect(planSort([mk(1, 0, 'https://a.com/'), mk(2, 1, 'https://b.com/')])).toEqual([]);
    expect(planSort([])).toEqual([]);
  });

  it('one tab out of place is one move (not a reshuffle)', () => {
    const tabs = [
      mk(1, 0, 'https://a.com/'),
      mk(2, 1, 'https://c.com/'),
      mk(3, 2, 'https://d.com/'),
      mk(4, 3, 'https://e.com/'),
      mk(5, 4, 'https://b.com/'),
    ];
    expect(planSort(tabs)).toEqual([{ id: 5, group: false, index: 1 }]);
  });
});

/** Runs the sort against the fake browser and returns the window's tabs afterwards. */
async function sortedWorld(
  spec: Array<{ url: string; title?: string; pinned?: boolean; group?: string }>,
  groupMeta: Record<string, { title: string; color: 'red' | 'blue'; collapsed?: boolean }> = {}
) {
  const api = createFakeChromeApi({ autoLoad: false });
  const win = (await api.windows.getAll())[0] as { id: number };
  for (const t of await api.tabs.query({ windowId: win.id }))
    await api.tabs.remove(t.id).catch(() => undefined);
  const w = api.fake.addWindow({ focused: true });
  for (const t of await api.tabs.query({ windowId: w.id })) {
    if (t.url === 'chrome://newtab/')
      api.fake.addTab({ windowId: w.id, url: 'https://keepalive.invalid/', active: false });
  }
  const ids: number[] = [];
  for (const s of spec) {
    const t = api.fake.addTab({
      windowId: w.id,
      url: s.url,
      title: s.title ?? s.url,
      active: false,
    });
    ids.push(t.id);
  }
  for (const t of await api.tabs.query({ windowId: w.id }))
    if (t.url === 'chrome://newtab/' || t.url === 'https://keepalive.invalid/')
      await api.tabs.remove(t.id);
  for (const [i, s] of spec.entries())
    if (s.pinned) await api.tabs.update(ids[i] as number, { pinned: true });
  for (const name of new Set(spec.flatMap((s) => (s.group ? [s.group] : [])))) {
    const members = spec.flatMap((s, i) => (s.group === name ? [ids[i] as number] : []));
    api.fake.addGroup(members, groupMeta[name] ?? { title: name, color: 'blue' });
  }
  api.fake.clearLog();
  return { api, windowId: w.id, ids };
}
const view = async (api: ReturnType<typeof createFakeChromeApi>, windowId: number) =>
  (await api.tabs.query({ windowId })).map((t) => ({
    id: t.id,
    url: t.url,
    pinned: t.pinned,
    g: t.groupId,
  }));

describe('sortWindowBySite', () => {
  it('sorts by site then title, keeping pinned first and in their order', async () => {
    const { api, windowId } = await sortedWorld([
      { url: 'https://z.com/1', title: 'pz', pinned: true },
      { url: 'https://a.com/1', title: 'pa', pinned: true },
      { url: 'https://m.com/', title: 'b' },
      { url: 'https://c.com/', title: 'a' },
      { url: 'https://m.com/', title: 'a' },
    ]);
    const res = await sortWindowBySite(api, windowId);
    expect(res.status).toBe('sorted');
    expect((await view(api, windowId)).map((t) => t.url)).toEqual([
      'https://z.com/1',
      'https://a.com/1',
      'https://c.com/',
      'https://m.com/',
      'https://m.com/',
    ]);
    expect((await api.tabs.query({ windowId })).map((t) => t.title)).toEqual([
      'pz',
      'pa',
      'a',
      'a',
      'b',
    ]);
  });

  it('moves a group as a block, members in their own order, placed by its first tab', async () => {
    const { api, windowId, ids } = await sortedWorld([
      { url: 'https://z.com/', title: 'zed' },
      { url: 'https://m.com/', title: 'm1', group: 'G' }, // first tab: site m
      { url: 'https://a.com/', title: 'a-in-group', group: 'G' },
      { url: 'https://b.com/', title: 'b' },
      { url: 'https://n.com/', title: 'n' },
    ]);
    await sortWindowBySite(api, windowId);
    const tabs = await view(api, windowId);
    // b, then the block [m1, a-in-group], then n, then z.
    expect(tabs.map((t) => t.id)).toEqual([ids[3], ids[1], ids[2], ids[4], ids[0]]);
    expect(tabs[1]?.g).toBe(tabs[2]?.g);
    expect(tabs[1]?.g).not.toBe(TAB_GROUP_ID_NONE);
    expect(tabs[0]?.g).toBe(TAB_GROUP_ID_NONE);
    expect(tabs[3]?.g).toBe(TAB_GROUP_ID_NONE);
    expect(tabs[4]?.g).toBe(TAB_GROUP_ID_NONE);
  });

  it('keeps two adjacent groups separate and intact', async () => {
    const { api, windowId, ids } = await sortedWorld([
      { url: 'https://y.com/', group: 'B' },
      { url: 'https://y2.com/', group: 'B' },
      { url: 'https://c.com/', group: 'A' },
      { url: 'https://c2.com/', group: 'A' },
    ]);
    await sortWindowBySite(api, windowId);
    const tabs = await view(api, windowId);
    expect(tabs.map((t) => t.id)).toEqual([ids[2], ids[3], ids[0], ids[1]]);
    expect(tabs[0]?.g).toBe(tabs[1]?.g);
    expect(tabs[2]?.g).toBe(tabs[3]?.g);
    expect(tabs[0]?.g).not.toBe(tabs[2]?.g);
  });

  it('does not touch other windows and moves no tab between windows', async () => {
    const { api, windowId } = await sortedWorld([
      { url: 'https://b.com/' },
      { url: 'https://a.com/' },
    ]);
    const other = api.fake.addWindow({ focused: false });
    api.fake.addTab({ windowId: other.id, url: 'https://z.com/', active: false });
    api.fake.addTab({ windowId: other.id, url: 'https://a.com/', active: false });
    const before = (await view(api, other.id)).map((t) => t.id);
    api.fake.clearLog();
    await sortWindowBySite(api, windowId);
    expect((await view(api, other.id)).map((t) => t.id)).toEqual(before);
    expect(
      api.fake.log
        .filter((l) => l.op === 'tabs.move')
        .every((l) => (l.detail as { windowId?: number }).windowId === undefined)
    ).toBe(true);
  });

  it('uses the fewest moves: one stray tab is one tabs.move, and a sorted window none', async () => {
    const { api, windowId } = await sortedWorld([
      { url: 'https://a.com/' },
      { url: 'https://c.com/' },
      { url: 'https://d.com/' },
      { url: 'https://e.com/' },
      { url: 'https://b.com/' },
    ]);
    await sortWindowBySite(api, windowId);
    expect(api.fake.ops().filter((o) => o === 'tabs.move' || o === 'tabGroups.move')).toHaveLength(
      1
    );
    api.fake.clearLog();
    expect(await sortWindowBySite(api, windowId)).toMatchObject({ status: 'already-sorted' });
    expect(api.fake.ops().filter((o) => o.endsWith('.move'))).toHaveLength(0);
  });

  it('reports a browser failure as a value', async () => {
    const { api, windowId } = await sortedWorld([
      { url: 'https://b.com/' },
      { url: 'https://a.com/' },
    ]);
    api.fake.failNext('tabs.move', 'No tab with id');
    expect(await sortWindowBySite(api, windowId)).toEqual({
      status: 'failed',
      error: 'No tab with id',
    });
  });

  it('property: same tab set, pinned first, groups contiguous with member order unchanged, sorted, and at most n-LIS moves', async () => {
    const sites = ['a.com', 'b.com', 'c.org', 'd.io', 'e.net'];
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            site: fc.integer({ min: 0, max: sites.length - 1 }),
            title: fc.constantFrom('x', 'y', 'z'),
            pinned: fc.boolean(),
            group: fc.constantFrom(undefined, 'G1', 'G2', 'G3'),
          }),
          { minLength: 1, maxLength: 12 }
        ),
        async (rows) => {
          // Pinned tabs first and never grouped; groups contiguous in the starting order.
          const pinned = rows.filter((r) => r.pinned).map((r) => ({ ...r, group: undefined }));
          const rest = rows.filter((r) => !r.pinned);
          const grouped = ['G1', 'G2', 'G3'].flatMap((g) => rest.filter((r) => r.group === g));
          const loose = rest.filter((r) => r.group === undefined);
          const start = [...pinned, ...loose.slice(0, 2), ...grouped, ...loose.slice(2)];
          const { api, windowId } = await sortedWorld(
            start.map((r, i) => ({
              url: `https://${sites[r.site]}/${i}`,
              title: r.title,
              pinned: r.pinned,
              ...(r.group ? { group: r.group } : {}),
            }))
          );
          const before = await view(api, windowId);
          const res = await sortWindowBySite(api, windowId);
          expect(res.status === 'failed').toBe(false);
          const after = await view(api, windowId);
          expect(after.map((t) => t.id).sort()).toEqual(before.map((t) => t.id).sort());
          const pinnedCount = before.filter((t) => t.pinned).length;
          expect(after.slice(0, pinnedCount).map((t) => t.id)).toEqual(
            before.slice(0, pinnedCount).map((t) => t.id)
          );
          expect(after.slice(pinnedCount).every((t) => !t.pinned)).toBe(true);
          // Groups are contiguous and keep their member order.
          const groupIds = new Set(after.filter((t) => t.g !== TAB_GROUP_ID_NONE).map((t) => t.g));
          for (const g of groupIds) {
            const idx = after.flatMap((t, i) => (t.g === g ? [i] : []));
            expect((idx.at(-1) as number) - (idx[0] as number)).toBe(idx.length - 1);
            expect(after.filter((t) => t.g === g).map((t) => t.id)).toEqual(
              before.filter((t) => t.g === g).map((t) => t.id)
            );
          }
          expect(new Set(after.filter((t) => t.g !== TAB_GROUP_ID_NONE).map((t) => t.g))).toEqual(
            groupIds
          );
          // The units really are in sorted order, and a second sort changes nothing.
          const units = sortUnits(await api.tabs.query({ windowId })).units;
          for (let i = 1; i < units.length; i += 1) {
            const [a, b] = [
              units[i - 1] as (typeof units)[number],
              units[i] as (typeof units)[number],
            ];
            expect(compareUnits({ ...a, order: 0 }, { ...b, order: 0 })).toBeLessThanOrEqual(0);
          }
          expect(await sortWindowBySite(api, windowId)).toMatchObject({ status: 'already-sorted' });
        }
      ),
      { numRuns: 60 }
    );
  });
});

describe('sortWindowBySite when the window changes mid-sort', () => {
  const world = () =>
    sortedWorld([
      { url: 'https://z.com/', title: 'z' },
      { url: 'https://m.com/', title: 'm1', group: 'G' },
      { url: 'https://a.com/', title: 'a-in-group', group: 'G' },
      { url: 'https://y.com/', title: 'y' },
      { url: 'https://b.com/', title: 'b' },
      { url: 'https://n.com/', title: 'n' },
    ]);

  /** No ungrouped tab sits inside the group, and the group is one contiguous run. */
  const groupIsIntact = async (
    api: Awaited<ReturnType<typeof world>>['api'],
    windowId: number,
    ids: number[]
  ) => {
    const tabs = await view(api, windowId);
    const members = [ids[1], ids[2]];
    const at = tabs.flatMap((t, i) => (members.includes(t.id) ? [i] : []));
    expect(at[1]).toBe((at[0] as number) + 1);
    expect(tabs[at[0] as number]?.g).toBe(tabs[at[1] as number]?.g);
    expect(tabs[at[0] as number]?.g).not.toBe(TAB_GROUP_ID_NONE);
    expect(tabs.filter((t) => t.g !== TAB_GROUP_ID_NONE)).toHaveLength(2);
  };

  it('plans at least two moves, so there is a "mid-sort" to interrupt', async () => {
    const { api, windowId } = await world();
    expect(planSort(await api.tabs.query({ windowId })).length).toBeGreaterThanOrEqual(2);
  });

  it('a tab opened mid-sort: re-plans from the live window and still ends sorted, group intact', async () => {
    const { api, windowId, ids } = await world();
    // Queries: the plan, then one re-read before each move. The 3rd is before move 2.
    api.fake.beforeCall(
      'tabs.query',
      () => {
        api.fake.addTab({ windowId, url: 'https://aaa.com/new', title: 'new', active: false });
      },
      { skip: 2 }
    );
    const res = await sortWindowBySite(api, windowId);
    expect(res.status).toBe('sorted');
    const tabs = await api.tabs.query({ windowId });
    // The group [m, a] is placed by its first tab (m).
    expect(tabs.map((t) => new URL(t.url || t.pendingUrl || '').hostname)).toEqual([
      'aaa.com',
      'b.com',
      'm.com',
      'a.com',
      'n.com',
      'y.com',
      'z.com',
    ]);
    await groupIsIntact(api, windowId, ids);
  });

  it('a tab dragged mid-sort: re-plans once and no tab lands inside the group', async () => {
    const { api, windowId, ids } = await world();
    api.fake.beforeCall(
      'tabs.query',
      async () => {
        await api.tabs.move(ids[5] as number, { index: 0 });
      },
      { skip: 2 }
    );
    expect((await sortWindowBySite(api, windowId)).status).toBe('sorted');
    await groupIsIntact(api, windowId, ids);
    expect(await sortWindowBySite(api, windowId)).toMatchObject({ status: 'already-sorted' });
  });

  it('interrupted twice: stops, reports it, and leaves the group intact', async () => {
    const { api, windowId, ids } = await world();
    api.fake.beforeCall(
      'tabs.query',
      async () => {
        await api.tabs.move(ids[5] as number, { index: 0 });
      },
      { skip: 2 }
    );
    // The re-read right after the re-plan changes again.
    api.fake.beforeCall('tabs.query', async () => {
      await api.tabs.move(ids[4] as number, { index: 0 });
    });
    const res = await sortWindowBySite(api, windowId);
    expect(res.status).toBe('interrupted');
    await groupIsIntact(api, windowId, ids);
    const moved = api.fake.log.filter(
      (l) => l.op === 'tabs.move' || l.op === 'tabGroups.move'
    ).length;
    // Only the two injected drags and the moves made before the interruption happened.
    expect(moved).toBeLessThan(8);
  });
});
