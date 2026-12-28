import {
  type BookmarkNode,
  type ChromeApi,
  getOtherBookmarksId,
  TAB_GROUP_ID_NONE,
  type Tab,
  WINDOW_ID_NONE,
} from './chrome-api';

/**
 * The ChromeApi contract suite (reset proposal §7.8, rule 5): behaviours domain code relies on,
 * written once and run against the in-memory fake in Vitest (`chrome-api.fake.test.ts`) and,
 * in M0b-3, against the real adapter in Playwright.
 *
 * Not covered here, on purpose: which window `tabs.group({ tabIds })` puts a NEW group in when no
 * `createProperties.windowId` is given. In the service worker it is the last-focused window (the
 * tab moves there); from an extension page it is that page's window. The Playwright harness runs
 * this suite from a page, so it would observe the page semantics, not the worker's, and a case
 * here would pass against real Chrome while the fake (which models the worker) differs. The
 * fake's default is therefore covered by a fake-only test, and domain code that needs a known
 * window passes `windowId` explicitly (`restoreStashedGroup`).
 *
 * This file imports NO test framework, so Playwright can load it. A case is
 * `{ name, run(api, assert, ctx) }`. `runChromeApiContract` takes the framework's
 * `describe`/`it` as a harness argument. Cases create everything they use and clean up through
 * `ctx.cleanup`, so they can run in a real, non-empty browser profile.
 *
 * Event timing: Chrome delivers events asynchronously, so cases never assert the relative order of
 * an event and a promise resolution. They `waitFor` the event and assert FINAL STATE.
 *
 * Every case here also passes against real Chrome (tests/tagged-chrome-api-contract.spec.ts, M0b-3).
 * Divergences that run found, all fixed in the fake: `tabs.discard` swaps the tab id (M2-2); `tabs.remove([live, missing])` closes the
 * live tab then rejects; `bookmarks.create` accepts `javascript:` and `data:` and rejects only
 * what is not an absolute URL; `storage.sync` quota errors say `Resource::kQuotaBytes(PerItem)`.
 * The alarms cases need the manifest's `alarms` permission (M2 added it). `storage.sync` also has write-rate limits
 * (120/min, 1800/h) that these cases can brush.
 */

export interface ContractAssert {
  ok(value: unknown, message?: string): void;
  equal<T>(actual: T, expected: T, message?: string): void;
  deepEqual(actual: unknown, expected: unknown, message?: string): void;
  /** The promise must reject; if `match` is given the message must contain/match it. */
  rejects(promise: Promise<unknown>, match?: string | RegExp, message?: string): Promise<void>;
}

export interface ContractContext {
  /** Register teardown (runs in reverse order, errors ignored, even if the case failed). */
  cleanup(fn: () => Promise<unknown> | unknown): void;
  /** Poll until `predicate` is truthy (real Chrome delivers events asynchronously). */
  waitFor(
    predicate: () => boolean | Promise<boolean>,
    message?: string,
    timeoutMs?: number
  ): Promise<void>;
  /** A unique token for URLs/keys, so cases don't collide with each other or a real profile. */
  unique(prefix: string): string;
  /**
   * A URL on site `a` or `b` (two different hosts) for tabs and windows to open. The fake uses
   * example.com / example.org; the real-Chrome run serves them from a local server so no case
   * needs external network. `slow: true` asks for a response that takes a moment, so a tab stays
   * `loading` long enough to observe.
   */
  pageUrl(path: string, site?: ContractSite, options?: { slow?: boolean }): string;
  /** A match pattern for `path` on a site (scheme + host, no port: patterns ignore ports). */
  pattern(path: string, site?: ContractSite): string;
  /** `*://*.host/path`, matching the site and its subdomains. */
  subdomainPattern(path: string, site?: ContractSite): string;
}

export type ContractSite = 'a' | 'b';

/** Origins the tab-opening cases navigate to (`https://example.com` style, with a port if needed). */
export type ContractSites = Record<ContractSite, string>;

export const FAKE_CONTRACT_SITES: ContractSites = {
  a: 'https://example.com',
  b: 'https://example.org',
};

export interface ContractCase {
  name: string;
  run(api: ChromeApi, assert: ContractAssert, ctx: ContractContext): Promise<void>;
}

export interface TestHarness {
  describe(name: string, fn: () => void): void;
  it(name: string, fn: () => Promise<void>): void;
}

// ---- small framework-free helpers ----------------------------------------------------------

function deepEq(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) =>
    deepEq((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
  );
}

export function createAssert(): ContractAssert {
  const fail = (msg: string, extra?: string): never => {
    throw new Error(extra ? `${msg}: ${extra}` : msg);
  };
  const show = (v: unknown) => JSON.stringify(v);
  return {
    ok: (v, m) => {
      if (!v) fail(m ?? 'expected a truthy value', show(v));
    },
    equal: (a, b, m) => {
      if (!Object.is(a, b)) fail(m ?? 'values differ', `${show(a)} !== ${show(b)}`);
    },
    deepEqual: (a, b, m) => {
      if (!deepEq(a, b)) fail(m ?? 'values differ', `${show(a)} vs ${show(b)}`);
    },
    rejects: async (p, match, m) => {
      try {
        await p;
      } catch (e) {
        const text = e instanceof Error ? e.message : String(e);
        const matched =
          match === undefined ||
          (typeof match === 'string' ? text.includes(match) : match.test(text));
        if (!matched)
          fail(m ?? 'rejected with an unexpected error', `"${text}" vs ${String(match)}`);
        return;
      }
      fail(m ?? 'expected the promise to reject');
    },
  };
}

let uniqueCounter = 0;
export function createContext(sites: ContractSites = FAKE_CONTRACT_SITES): {
  ctx: ContractContext;
  teardown(): Promise<void>;
} {
  const cleanups: Array<() => Promise<unknown> | unknown> = [];
  const runId = Date.now().toString(36);
  const ctx: ContractContext = {
    cleanup: (fn) => {
      cleanups.push(fn);
    },
    waitFor: async (predicate, message, timeoutMs = 2000) => {
      const start = Date.now();
      while (!(await predicate())) {
        if (Date.now() - start > timeoutMs) throw new Error(message ?? 'timed out waiting');
        await new Promise((r) => setTimeout(r, 5));
      }
    },
    unique: (prefix) => `${prefix}-${runId}-${++uniqueCounter}`,
    pageUrl: (path, site = 'a', options) =>
      `${sites[site]}/${path}${options?.slow ? '?slow=1' : ''}`,
    pattern: (path, site = 'a') => {
      const u = new URL(sites[site]);
      return `${u.protocol}//${u.hostname}/${path}`;
    },
    subdomainPattern: (path, site = 'a') => `*://*.${new URL(sites[site]).hostname}/${path}`,
  };
  return {
    ctx,
    teardown: async () => {
      for (const fn of cleanups.reverse()) {
        try {
          await fn();
        } catch {
          // best effort
        }
      }
    },
  };
}

// ---- helpers shared by cases ---------------------------------------------------------------

async function newFolder(
  api: ChromeApi,
  ctx: ContractContext,
  name = 'contract'
): Promise<BookmarkNode> {
  const other = await getOtherBookmarksId(api);
  const folder = await api.bookmarks.create({ parentId: other, title: ctx.unique(name) });
  ctx.cleanup(() => api.bookmarks.removeTree(folder.id));
  return folder;
}

async function newTab(
  api: ChromeApi,
  ctx: ContractContext,
  props: Parameters<ChromeApi['tabs']['create']>[0]
): Promise<Tab> {
  const created = await api.tabs.create(props);
  ctx.cleanup(() => api.tabs.remove(created.id));
  // Queries match committed URLs only, so wait for the navigation to finish.
  await loaded(api, ctx, created.id);
  return api.tabs.get(created.id);
}

async function loaded(api: ChromeApi, ctx: ContractContext, tabId: number): Promise<void> {
  await ctx.waitFor(
    async () => (await api.tabs.get(tabId)).status === 'complete',
    `tab ${tabId} never finished loading`,
    10_000
  );
}

/** A fresh window with `count` loaded tabs, the tabs at `groupAt` (indexes) grouped. */
async function groupedWindow(
  api: ChromeApi,
  ctx: ContractContext,
  count: number,
  groupAt: number[]
): Promise<{ windowId: number; ids: number[] }> {
  const win = await api.windows.create({ url: ctx.pageUrl(ctx.unique('gw0')), focused: false });
  ctx.cleanup(() => api.windows.remove(win.id));
  const [first] = await api.tabs.query({ windowId: win.id });
  const ids = [(first as Tab).id];
  await loaded(api, ctx, ids[0] as number);
  for (let i = 1; i < count; i += 1) {
    const t = await api.tabs.create({
      windowId: win.id,
      url: ctx.pageUrl(ctx.unique(`gw${i}`)),
      active: false,
    });
    await loaded(api, ctx, t.id);
    ids.push(t.id);
  }
  if (groupAt.length > 0) {
    await api.tabs.group({
      tabIds: groupAt.map((i) => ids[i] as number),
      createProperties: { windowId: win.id },
    });
  }
  return { windowId: win.id, ids };
}

const MISSING_TAB_ID = 2_000_000_000;

// ---- the cases -----------------------------------------------------------------------------

export const chromeApiContractCases: ContractCase[] = [
  {
    name: 'tabs.create returns distinct ids and tabs.get finds them',
    async run(api, assert, ctx) {
      const a = await newTab(api, ctx, {
        url: ctx.pageUrl(ctx.unique('a')),
        active: false,
      });
      const b = await newTab(api, ctx, {
        url: ctx.pageUrl(ctx.unique('b')),
        active: false,
      });
      assert.ok(a.id !== b.id, 'ids are distinct');
      assert.equal((await api.tabs.get(a.id)).id, a.id);
      assert.equal((await api.tabs.get(b.id)).windowId, b.windowId);
      assert.ok(
        a.favIconUrl === undefined || typeof a.favIconUrl === 'string',
        'favIconUrl is optional string'
      );
    },
  },
  {
    name: 'tabs.get on a missing id rejects',
    async run(api, assert) {
      await assert.rejects(api.tabs.get(MISSING_TAB_ID), /No tab with id/);
    },
  },
  {
    name: 'tabs.remove on a missing id rejects',
    async run(api, assert) {
      await assert.rejects(api.tabs.remove(MISSING_TAB_ID), /No tab with id/);
    },
  },
  {
    name: 'tabs.remove fires onRemoved with the tab and window id, and the tab is gone',
    async run(api, assert, ctx) {
      const tab = await newTab(api, ctx, {
        url: ctx.pageUrl(ctx.unique('r')),
        active: false,
      });
      const seen: Array<{ tabId: number; windowId: number }> = [];
      ctx.cleanup(
        api.tabs.onRemoved((tabId, info) => seen.push({ tabId, windowId: info.windowId }))
      );
      await api.tabs.remove(tab.id);
      await ctx.waitFor(() => seen.some((s) => s.tabId === tab.id), 'onRemoved never fired');
      assert.equal(seen.find((s) => s.tabId === tab.id)?.windowId, tab.windowId);
      assert.equal(seen.filter((s) => s.tabId === tab.id).length, 1, 'fired once');
      await assert.rejects(api.tabs.get(tab.id), /No tab with id/);
    },
  },
  {
    name: 'tabs.remove removes ids in order and stops at the first missing one, rejecting',
    async run(api, assert, ctx) {
      const first = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('lm1')), active: false });
      const second = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('lm2')), active: false });
      // Verified against real Chrome: the live tab BEFORE the missing id is closed, and the call rejects.
      await assert.rejects(api.tabs.remove([first.id, MISSING_TAB_ID]), /No tab with id/);
      await assert.rejects(api.tabs.get(first.id), /No tab with id/);
      // A live tab AFTER the missing id is not reached.
      await assert.rejects(api.tabs.remove([MISSING_TAB_ID, second.id]), /No tab with id/);
      assert.equal((await api.tabs.get(second.id)).id, second.id, 'the later tab survived');
    },
  },
  {
    name: 'a new tab is loading, with a pendingUrl and no URL-as-title, until its navigation completes',
    async run(api, assert, ctx) {
      const url = ctx.pageUrl(ctx.unique('load'), 'a', { slow: true });
      const created = await api.tabs.create({ url, active: false });
      ctx.cleanup(() => api.tabs.remove(created.id));
      assert.equal(created.status, 'loading');
      assert.equal(created.pendingUrl, url);
      assert.ok(created.title !== url, 'the title is not the URL while loading');
      await loaded(api, ctx, created.id);
      const done = await api.tabs.get(created.id);
      assert.equal(done.url, url);
      assert.equal(done.pendingUrl, undefined);
    },
  },
  {
    name: 'windows.create with a tabId moves that tab, keeping its id and no group',
    async run(api, assert, ctx) {
      const tab = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('own')), active: false });
      await loaded(api, ctx, tab.id);
      await api.tabs.group({ tabIds: tab.id, createProperties: { windowId: tab.windowId } });
      const win = await api.windows.create({ tabId: tab.id, focused: false });
      ctx.cleanup(() => api.windows.remove(win.id));
      const inWindow = await api.tabs.query({ windowId: win.id });
      assert.deepEqual(
        inWindow.map((t) => t.id),
        [tab.id]
      );
      assert.equal(inWindow[0]?.groupId ?? -1, -1);
    },
  },
  {
    name: 'scripting.insertCSS without host access rejects',
    async run(api, assert, ctx) {
      const tab = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('css')) });
      await loaded(api, ctx, tab.id);
      await assert.rejects(api.scripting.insertCSS({ target: { tabId: tab.id }, css: 'a{}' }));
    },
  },
  {
    name: 'management and browsingData reject without their optional permissions',
    async run(api, assert) {
      await assert.rejects(api.management.getAll());
      await assert.rejects(
        api.browsingData.remove({ origins: ['https://example.com'] }, { localStorage: true })
      );
    },
  },
  {
    name: 'closing the last tab of a window closes the window',
    async run(api, assert, ctx) {
      const win = await api.windows.create({
        url: ctx.pageUrl(ctx.unique('last')),
        focused: false,
      });
      ctx.cleanup(() => api.windows.remove(win.id));
      const [only] = await api.tabs.query({ windowId: win.id });
      assert.ok(only, 'the new window has a tab');
      await api.tabs.remove(only?.id as number);
      await ctx.waitFor(
        () =>
          api.windows.get(win.id).then(
            () => false,
            () => true
          ),
        'the window did not close with its last tab'
      );
    },
  },
  {
    name: 'an unsubscribed listener stops receiving events',
    async run(api, assert, ctx) {
      let count = 0;
      const unsubscribe = api.tabs.onCreated(() => {
        count += 1;
      });
      await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('u1')), active: false });
      await ctx.waitFor(() => count >= 1, 'onCreated never fired');
      unsubscribe();
      const before = count;
      await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('u2')), active: false });
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(count, before, 'no events after unsubscribe');
    },
  },
  {
    name: 'tabs.query filters by url match pattern',
    async run(api, assert, ctx) {
      const token = ctx.unique('q');
      const com = await newTab(api, ctx, { url: ctx.pageUrl(`${token}/a`), active: false });
      const org = await newTab(api, ctx, { url: ctx.pageUrl(`${token}/b`, 'b'), active: false });
      const ids = async (url: string | string[]) =>
        (await api.tabs.query({ url })).map((t) => t.id);

      const exact = await ids(ctx.pattern(`${token}/*`));
      assert.ok(exact.includes(com.id) && !exact.includes(org.id), 'host + path pattern');

      const sub = await ids(ctx.subdomainPattern(`${token}/*`, 'b'));
      assert.ok(
        sub.includes(org.id) && !sub.includes(com.id),
        'wildcard scheme and subdomain host'
      );

      const both = await ids([ctx.pattern(`${token}/*`), ctx.pattern(`${token}/*`, 'b')]);
      assert.ok(both.includes(com.id) && both.includes(org.id), 'array of patterns is a union');

      const all = await ids('<all_urls>');
      assert.ok(all.includes(com.id) && all.includes(org.id), '<all_urls>');

      await assert.rejects(api.tabs.query({ url: 'not a pattern' }), /Invalid url pattern/);
    },
  },
  {
    name: 'tabs.query filters by windowId and active',
    async run(api, assert, ctx) {
      const win = await api.windows.create({
        url: ctx.pageUrl(ctx.unique('w')),
        focused: false,
      });
      ctx.cleanup(() => api.windows.remove(win.id));
      const [first] = await api.tabs.query({ windowId: win.id });
      await loaded(api, ctx, first?.id as number);
      const extra = await newTab(api, ctx, {
        windowId: win.id,
        url: ctx.pageUrl(ctx.unique('w2')),
        active: false,
      });
      const inWindow = await api.tabs.query({ windowId: win.id });
      assert.equal(inWindow.length, 2, 'two tabs in the new window');
      assert.ok(inWindow.every((t) => t.windowId === win.id));
      const active = await api.tabs.query({ windowId: win.id, active: true });
      assert.equal(active.length, 1, 'exactly one active tab per window');
      assert.ok(active[0]?.id !== extra.id, 'the background tab is not active');
      const inactive = await api.tabs.query({ windowId: win.id, active: false });
      assert.deepEqual(
        inactive.map((t) => t.id),
        [extra.id]
      );
    },
  },
  {
    name: 'tabs.update activating a tab deactivates its siblings and fires onActivated',
    async run(api, assert, ctx) {
      const a = await newTab(api, ctx, {
        url: ctx.pageUrl(ctx.unique('x')),
        active: true,
      });
      const b = await newTab(api, ctx, {
        windowId: a.windowId,
        url: ctx.pageUrl(ctx.unique('y')),
        active: false,
      });
      const activated: number[] = [];
      ctx.cleanup(api.tabs.onActivated((info) => activated.push(info.tabId)));
      await api.tabs.update(b.id, { active: true });
      await ctx.waitFor(() => activated.includes(b.id), 'onActivated never fired');
      assert.equal((await api.tabs.get(b.id)).active, true);
      assert.equal((await api.tabs.get(a.id)).active, false);
    },
  },
  {
    name: 'tabs.onActivated reports the window, and an activated tab gets a lastAccessed time',
    async run(api, assert, ctx) {
      const a = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('x')), active: true });
      const b = await newTab(api, ctx, {
        windowId: a.windowId,
        url: ctx.pageUrl(ctx.unique('y')),
        active: false,
      });
      const seen: Array<{ tabId: number; windowId: number }> = [];
      ctx.cleanup(api.tabs.onActivated((info) => seen.push(info)));
      const before = Date.now() - 5000;
      await api.tabs.update(b.id, { active: true });
      await ctx.waitFor(() => seen.some((s) => s.tabId === b.id), 'onActivated never fired');
      assert.equal(seen.find((s) => s.tabId === b.id)?.windowId, a.windowId);
      const last = (await api.tabs.get(b.id)).lastAccessed;
      assert.ok(typeof last === 'number' && last >= before, 'lastAccessed is a recent time');
    },
  },
  {
    name: 'windows.update focused fires onFocusChanged with the window id; WINDOW_ID_NONE is -1',
    async run(api, assert, ctx) {
      assert.equal(WINDOW_ID_NONE, -1);
      const win = await api.windows.create({ url: ctx.pageUrl(ctx.unique('f')), focused: false });
      ctx.cleanup(() => api.windows.remove(win.id));
      const other = await api.windows.create({ url: ctx.pageUrl(ctx.unique('g')), focused: true });
      ctx.cleanup(() => api.windows.remove(other.id));
      const seen: number[] = [];
      ctx.cleanup(api.windows.onFocusChanged((id) => seen.push(id)));
      await api.windows.update(win.id, { focused: true });
      await ctx.waitFor(() => seen.includes(win.id), 'onFocusChanged never reported the window');
    },
  },
  {
    name: 'windows.update sets bounds (left/top/width/height) for window tiling; windows.get reports them',
    async run(api, assert, ctx) {
      // M3 compare-environments fallback (§7.15): two windows side by side via bounds. The
      // numbers sit well inside any screen so a real window manager has nothing to clamp.
      const win = await api.windows.create({ url: ctx.pageUrl(ctx.unique('tile')), focused: true });
      ctx.cleanup(() => api.windows.remove(win.id));
      const bounds = { left: 120, top: 60, width: 500, height: 400 };
      const updated = await api.windows.update(win.id, { state: 'normal', ...bounds });
      assert.equal(updated.left, bounds.left, 'update echoes left');
      assert.equal(updated.top, bounds.top, 'update echoes top');
      assert.equal(updated.width, bounds.width, 'update echoes width');
      assert.equal(updated.height, bounds.height, 'update echoes height');
      const got = await api.windows.get(win.id);
      assert.equal(got.left, bounds.left, 'get reports left');
      assert.equal(got.top, bounds.top, 'get reports top');
      assert.equal(got.width, bounds.width, 'get reports width');
      assert.equal(got.height, bounds.height, 'get reports height');
      assert.equal(got.state, 'normal');
      await assert.rejects(
        api.windows.update(999_999_999, { width: 100 }),
        /No window with id/,
        'a missing window rejects'
      );
    },
  },
  {
    name: 'windows.create with tabId moves that tab into a new window, and the emptied window closes',
    async run(api, assert, ctx) {
      const source = await api.windows.create({
        url: ctx.pageUrl(ctx.unique('mv')),
        focused: false,
      });
      const [tab] = await api.tabs.query({ windowId: source.id });
      assert.ok(tab, 'the new window has a tab');
      const made = await api.windows.create({ tabId: (tab as Tab).id, focused: false });
      ctx.cleanup(() => api.windows.remove(made.id));
      assert.equal((await api.tabs.get((tab as Tab).id)).windowId, made.id);
      await ctx.waitFor(
        () =>
          api.windows.get(source.id).then(
            () => false,
            () => true
          ),
        'the emptied window stayed'
      );
    },
  },
  {
    name: 'moving to another window keeps a tab pinned, and a group its title and colour (merge)',
    async run(api, assert, ctx) {
      const from = await api.windows.create({ url: ctx.pageUrl(ctx.unique('p')), focused: false });
      const to = await api.windows.create({ url: ctx.pageUrl(ctx.unique('q')), focused: false });
      ctx.cleanup(() => api.windows.remove(to.id));
      ctx.cleanup(() => api.windows.remove(from.id));
      const [pin] = await api.tabs.query({ windowId: from.id });
      const member = await api.tabs.create({ windowId: from.id, active: false });
      await api.tabs.update((pin as Tab).id, { pinned: true });
      const gid = await api.tabs.group({
        tabIds: [member.id],
        createProperties: { windowId: from.id },
      });
      await api.tabGroups.update(gid, { title: 'merge', color: 'red' });
      await api.tabs.move((pin as Tab).id, { windowId: to.id, index: 0 });
      await api.tabs.update((pin as Tab).id, { pinned: true });
      await api.tabGroups.move(gid, { windowId: to.id, index: -1 });
      const group = await api.tabGroups.get(gid);
      assert.deepEqual([group.windowId, group.title, group.color], [to.id, 'merge', 'red']);
      const tabs = await api.tabs.query({ windowId: to.id });
      assert.equal(tabs.find((t) => t.id === (pin as Tab).id)?.pinned, true);
      assert.equal(tabs.find((t) => t.id === member.id)?.groupId, gid);
    },
  },
  {
    name: 'commands.getAll lists the keyboard commands, each with its shortcut or an empty string',
    async run(api, assert) {
      const commands = await api.commands.getAll();
      const palette = commands.find((c) => c.name === 'open-palette');
      assert.ok(palette);
      assert.ok(commands.every((c) => typeof c.shortcut === 'string'));
    },
  },
  {
    name: 'system.display.getInfo lists the screens with a work area',
    async run(api, assert) {
      const displays = await api.system.display.getInfo();
      assert.ok(displays.some((d) => d.isPrimary));
      for (const d of displays) assert.ok(d.workArea.width > 0 && d.workArea.height > 0);
    },
  },
  {
    name: 'split view: createSplit pairs adjacent tabs, unsplit frees them, create joins a split',
    async run(api, assert, ctx) {
      const win = await api.windows.create({ url: ctx.pageUrl(ctx.unique('sv')), focused: true });
      ctx.cleanup(() => api.windows.remove(win.id));
      const [first] = await api.tabs.query({ windowId: win.id });
      const a = (first as Tab).id;
      const b = (await api.tabs.create({ windowId: win.id, active: false })).id;
      await api.tabs.createSplit?.([a, b]);
      const split = (await api.tabs.get(a)).splitViewId as number;
      assert.ok(split >= 0);
      assert.equal((await api.tabs.get(b)).splitViewId, split);
      await api.tabs.unsplit?.(split);
      assert.equal((await api.tabs.get(a)).splitViewId, -1);
      await api.tabs.remove(b);
      // The documented refusals of `splitWithTabId`: another window, a place that is not adjacent.
      const other = await api.windows.create({ url: ctx.pageUrl(ctx.unique('sv2')) });
      ctx.cleanup(() => api.windows.remove(other.id));
      const count = async () => (await api.tabs.query({})).length;
      const before = await count();
      const wrong = [{ windowId: other.id }, { windowId: win.id, index: 99 }, { pinned: true }];
      for (const bad of wrong) {
        const refused = await api.tabs.create({ windowId: win.id, ...bad, splitWithTabId: a }).then(
          () => false,
          () => true
        );
        assert.ok(refused, `accepted ${JSON.stringify(bad)}`);
      }
      assert.equal(await count(), before);
      const c = await api.tabs.create({ windowId: win.id, splitWithTabId: a, active: false });
      assert.equal((await api.tabs.get(c.id)).splitViewId, (await api.tabs.get(a)).splitViewId);
    },
  },
  {
    name: 'action.openPopup resolves from an extension page, matching real Chrome',
    async run(api) {
      // Real Chrome permits this call from an extension page without a separate gesture; the
      // toolbar-popup self-probe relies on it. This is deliberately different from activeTab,
      // which an extension page still cannot grant to itself for scripting.
      await api.action.openPopup();
    },
  },
  {
    name: 'action badge text and title are read back as set',
    async run(api, assert, ctx) {
      ctx.cleanup(async () => {
        await api.action.setBadgeText({ text: '' });
        await api.action.setTitle({ title: '' });
      });
      await api.action.setBadgeText({ text: '!' });
      await api.action.setTitle({ title: 'Tagged: a result' });
      assert.equal(await api.action.getBadgeText({}), '!');
      assert.equal(await api.action.getTitle({}), 'Tagged: a result');
      await api.action.setBadgeText({ text: '' });
      assert.equal(await api.action.getBadgeText({}), '');
    },
  },
  {
    name: 'a badge of one tab shows on that tab only, over the common one, until it goes elsewhere',
    async run(api, assert, ctx) {
      ctx.cleanup(() => api.action.setBadgeText({ text: '' }));
      const a = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('badge-a')) });
      const b = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('badge-b')) });
      await api.action.setBadgeText({ text: '!' });
      await api.action.setBadgeText({ text: '•', tabId: a.id });
      await api.action.setBadgeBackgroundColor({ color: '#e8743b', tabId: a.id });
      assert.equal(await api.action.getBadgeText({ tabId: a.id }), '•');
      assert.equal(await api.action.getBadgeText({ tabId: b.id }), '!');
      assert.equal(await api.action.getBadgeText({}), '!');
      await api.tabs.update(a.id, { url: ctx.pageUrl(ctx.unique('badge-c')) });
      await ctx.waitFor(
        async () => (await api.action.getBadgeText({ tabId: a.id })) === '!',
        'the badge outlived the page'
      );
    },
  },
  {
    name: 'scripting.executeScript without an activeTab grant rejects without running the function',
    async run(api, assert, ctx) {
      const tab = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('no-grant')) });
      await assert.rejects(
        api.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => 'must-not-run',
        })
      );
    },
  },
  {
    name: 'scripting.executeScript targets one documentId, which a navigation retires',
    async run(api, assert, ctx) {
      const tab = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('doc-a')) });
      const run = (documentIds?: string[]) =>
        api.scripting.executeScript({
          target: { tabId: tab.id, ...(documentIds ? { documentIds } : {}) },
          func: () => 1,
        });
      // Without host access (the shipped manifest) nothing runs; a build holding it goes on.
      if (!(await api.permissions.contains({ origins: [ctx.pattern('*')] }))) {
        await assert.rejects(run(['no-such-document']));
        return;
      }
      await ctx.waitFor(async () => (await api.tabs.get(tab.id)).status === 'complete');
      const [first] = await run();
      const documentId = first?.documentId as string;
      assert.ok(documentId, 'a frame result names its document');
      const [again] = await run([documentId]);
      assert.equal(again?.documentId, documentId);

      const next = ctx.pageUrl(ctx.unique('doc-b'));
      await api.tabs.update(tab.id, { url: next });
      await ctx.waitFor(async () => {
        const t = await api.tabs.get(tab.id);
        return t.url === next && t.status === 'complete';
      });
      await assert.rejects(run([documentId]));
    },
  },
  {
    name: 'tabs.move keeps the tab id and changes its window; the source window keeps its other tabs',
    async run(api, assert, ctx) {
      const w1 = await api.windows.create({ url: ctx.pageUrl(ctx.unique('m1')), focused: false });
      ctx.cleanup(() => api.windows.remove(w1.id));
      const w2 = await api.windows.create({ url: ctx.pageUrl(ctx.unique('m2')), focused: false });
      ctx.cleanup(() => api.windows.remove(w2.id));
      const tab = await newTab(api, ctx, {
        windowId: w1.id,
        url: ctx.pageUrl(ctx.unique('mv')),
        active: false,
      });
      const moved = await api.tabs.move(tab.id, { windowId: w2.id, index: -1 });
      assert.equal(moved.id, tab.id);
      assert.equal((await api.tabs.get(tab.id)).windowId, w2.id);
      assert.equal((await api.tabs.query({ windowId: w1.id })).length, 1);
      await assert.rejects(api.tabs.move(MISSING_TAB_ID, { index: 0 }), /No tab with id/);
    },
  },
  {
    name: 'tabs.move with index -1 puts the tab at the end of the window',
    async run(api, assert, ctx) {
      const { ids, windowId } = await groupedWindow(api, ctx, 3, []);
      await api.tabs.move(ids[0] as number, { index: -1 });
      const order = (await api.tabs.query({ windowId })).map((t) => ids.indexOf(t.id));
      assert.deepEqual(order, [1, 2, 0]);
    },
  },
  {
    name: 'tabs.onMoved fires for a move within a window, not for a tab Chrome groups as it opens',
    async run(api, assert, ctx) {
      const { ids, windowId } = await groupedWindow(api, ctx, 3, [0, 1]);
      const { groupId } = await api.tabs.get(ids[0] as number);
      const moved: number[] = [];
      ctx.cleanup(api.tabs.onMoved((id) => moved.push(id)));
      const index = (await api.tabs.get(ids[1] as number)).index;
      const inside = await newTab(api, ctx, {
        windowId,
        index,
        url: ctx.pageUrl(ctx.unique('in-group')),
        active: false,
      });
      await api.tabs.move(ids[2] as number, { index: 0 });
      await ctx.waitFor(() => moved.includes(ids[2] as number), 'onMoved never fired');
      assert.equal((await api.tabs.get(inside.id)).groupId, groupId);
      assert.equal(moved.includes(inside.id), false);
    },
  },
  {
    name: 'tabs.sendMessage rejects when nothing in the tab is listening',
    async run(api, assert, ctx) {
      const tab = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('quiet')), active: false });
      await loaded(api, ctx, tab.id);
      await assert.rejects(api.tabs.sendMessage(tab.id, { type: 'x' }), /Receiving end/);
      const off = api.permissions.onRemoved(() => undefined);
      off();
    },
  },
  {
    // Chrome swaps a tab's id only for prerender and similar, which a case cannot trigger. This
    // checks the adapter wiring: the event exists, subscribes and unsubscribes cleanly.
    name: 'tabs.onReplaced can be subscribed to and unsubscribed from',
    async run(api, assert) {
      const off = api.tabs.onReplaced(() => undefined);
      assert.equal(typeof off, 'function');
      off();
    },
  },
  {
    // Found against Chrome 143: discarding a background tab returns a NEW tab (new id, same place,
    // `discarded`, status `unloaded`) and fires `onReplaced(newId, oldId)`; the old id is gone.
    // The id swap is what the domain must handle (MRU, Shelf's first-seen map). Chrome (headless
    // at least) also discards the ACTIVE tab; real UI Chrome may refuse. Not asserted either way:
    // domain code never asks Chrome to discard the active tab. The test browser must not emulate a
    // viewport (tests/support/extension-fixture.ts), or Chrome crashes on discard.
    name: 'tabs.discard returns the replacement tab with a new id and fires onReplaced; the old id is gone',
    async run(api, assert, ctx) {
      const tab = await newTab(api, ctx, {
        url: ctx.pageUrl(ctx.unique('discard')),
        active: false,
      });
      const replaced: Array<[number, number]> = [];
      const off = api.tabs.onReplaced((added, removed) => replaced.push([added, removed]));
      ctx.cleanup(off);
      const result = await api.tabs.discard(tab.id);
      assert.ok(result, 'discard resolves the discarded tab');
      const next = result as Tab;
      ctx.cleanup(() => api.tabs.remove(next.id));
      assert.ok(next.id !== tab.id, 'the discarded tab has a new id');
      assert.equal(next.discarded, true);
      assert.equal(next.status, 'unloaded');
      assert.equal(next.url, tab.url);
      assert.equal(next.windowId, tab.windowId);
      assert.equal(next.index, tab.index);
      await ctx.waitFor(
        () => replaced.some(([a, r]) => a === next.id && r === tab.id),
        'onReplaced(newId, oldId) never fired'
      );
      await assert.rejects(api.tabs.get(tab.id), /No tab with id/);
      assert.equal((await api.tabs.get(next.id)).discarded, true);
    },
  },
  {
    name: 'tabs.discard rejects on a missing id and on a tab that is already discarded',
    async run(api, assert, ctx) {
      await assert.rejects(api.tabs.discard(MISSING_TAB_ID), /No tab with id/);
      const tab = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('twice')), active: false });
      const first = (await api.tabs.discard(tab.id)) as Tab;
      ctx.cleanup(() => api.tabs.remove(first.id));
      await assert.rejects(api.tabs.discard(first.id), /Cannot discard tab/);
    },
  },
  {
    name: 'tabs.create keeps openerTabId, and grouping and ungrouping report the new groupId',
    async run(api, assert, ctx) {
      const opener = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('opener')) });
      const child = await newTab(api, ctx, {
        url: ctx.pageUrl(ctx.unique('child')),
        openerTabId: opener.id,
        active: false,
      });
      assert.equal((await api.tabs.get(child.id)).openerTabId, opener.id);
      const seen: number[] = [];
      const off = api.tabs.onUpdated((id, change) => {
        if (id === child.id && change.groupId !== undefined) seen.push(change.groupId);
      });
      ctx.cleanup(off);
      const groupId = await api.tabs.group({
        tabIds: child.id,
        createProperties: { windowId: child.windowId },
      });
      await ctx.waitFor(() => seen.includes(groupId), 'no onUpdated for joining a group');
      await api.tabs.ungroup(child.id);
      await ctx.waitFor(() => seen.includes(-1), 'no onUpdated for leaving a group');
    },
  },
  {
    name: 'sessions.getDevices rejects without the optional permission',
    async run(api, assert) {
      await assert.rejects(api.sessions.getDevices(), /sessions|permission/i);
    },
  },
  {
    name: 'the omnibox: setDefaultSuggestion accepts markup, and its events subscribe and unsubscribe',
    async run(api, assert) {
      // Chrome delivers omnibox events only to the address bar, so a case cannot drive them.
      api.omnibox.setDefaultSuggestion({
        description: 'Search tabs and saved pages: <match>%s</match>',
      });
      const offs = [
        api.omnibox.onInputStarted(() => undefined),
        api.omnibox.onInputChanged(() => undefined),
        api.omnibox.onInputEntered(() => undefined),
        api.omnibox.onInputCancelled(() => undefined),
      ];
      for (const off of offs) {
        assert.equal(typeof off, 'function');
        off();
      }
    },
  },
  {
    name: 'windows.get on a missing id rejects; windows.create then get and remove',
    async run(api, assert, ctx) {
      await assert.rejects(api.windows.get(MISSING_TAB_ID), /No window with id/);
      const win = await api.windows.create({
        url: ctx.pageUrl(ctx.unique('win')),
        focused: false,
      });
      assert.equal((await api.windows.get(win.id)).id, win.id);
      await api.windows.remove(win.id);
      await assert.rejects(api.windows.get(win.id), /No window with id/);
    },
  },
  {
    name: 'bookmarks: create, get, getChildren order, search and update',
    async run(api, assert, ctx) {
      const folder = await newFolder(api, ctx);
      const url1 = `https://example.com/${ctx.unique('b1')}`;
      const url2 = `https://example.com/${ctx.unique('b2')}`;
      const b1 = await api.bookmarks.create({ parentId: folder.id, title: 'One', url: url1 });
      const b2 = await api.bookmarks.create({ parentId: folder.id, title: 'Two', url: url2 });

      const got = await api.bookmarks.get(b1.id);
      assert.equal(got.url, url1);
      assert.equal(got.title, 'One');
      assert.equal(got.parentId, folder.id);

      const children = await api.bookmarks.getChildren(folder.id);
      assert.deepEqual(
        children.map((c) => c.id),
        [b1.id, b2.id],
        'children keep creation order'
      );
      assert.equal(folder.url, undefined, 'a folder has no url');

      const found = await api.bookmarks.search({ url: url2 });
      assert.deepEqual(
        found.map((n) => n.id),
        [b2.id]
      );

      const changed: Array<{ id: string; title: string }> = [];
      ctx.cleanup(api.bookmarks.onChanged((id, info) => changed.push({ id, title: info.title })));
      await api.bookmarks.update(b1.id, { title: 'Renamed' });
      await ctx.waitFor(() => changed.some((c) => c.id === b1.id), 'onChanged never fired');
      assert.equal(changed.find((c) => c.id === b1.id)?.title, 'Renamed');
      assert.equal((await api.bookmarks.get(b1.id)).title, 'Renamed');
    },
  },
  {
    name: 'bookmarks.get on a missing id rejects',
    async run(api, assert) {
      await assert.rejects(api.bookmarks.get('999999999'), /Can't find bookmark/);
    },
  },
  {
    name: 'bookmarks.remove rejects on a non-empty folder; removeTree cascades and fires onRemoved once',
    async run(api, assert, ctx) {
      const parent = await newFolder(api, ctx);
      const folder = await api.bookmarks.create({ parentId: parent.id, title: 'Sub' });
      const inner = await api.bookmarks.create({
        parentId: folder.id,
        title: 'inner',
        url: `https://example.com/${ctx.unique('in')}`,
      });
      const nested = await api.bookmarks.create({ parentId: folder.id, title: 'nested' });
      const deep = await api.bookmarks.create({
        parentId: nested.id,
        title: 'deep',
        url: `https://example.com/${ctx.unique('deep')}`,
      });

      await assert.rejects(api.bookmarks.remove(folder.id), /non-empty/i);
      assert.equal(
        (await api.bookmarks.get(inner.id)).id,
        inner.id,
        'children survive the rejected remove'
      );

      const removed: Array<{ id: string; parentId: string }> = [];
      ctx.cleanup(
        api.bookmarks.onRemoved((id, info) => removed.push({ id, parentId: info.parentId }))
      );
      await api.bookmarks.removeTree(folder.id);
      await ctx.waitFor(() => removed.some((r) => r.id === folder.id), 'onRemoved never fired');
      // Give any (unexpected) extra events for the children a moment to arrive.
      await new Promise((r) => setTimeout(r, 50));

      assert.deepEqual(
        removed.filter((r) => r.id === folder.id).map((r) => r.parentId),
        [parent.id],
        'one onRemoved for the folder, naming its old parent'
      );
      await assert.rejects(api.bookmarks.get(inner.id));
      await assert.rejects(api.bookmarks.get(deep.id));
      await assert.rejects(api.bookmarks.get(folder.id));
      assert.deepEqual(await api.bookmarks.getChildren(parent.id), [], 'parent no longer lists it');
    },
  },
  {
    name: 'bookmarks.onRemoved fires for each removed bookmark, and they are gone',
    async run(api, assert, ctx) {
      const folder = await newFolder(api, ctx);
      const mk = (n: string) =>
        api.bookmarks.create({
          parentId: folder.id,
          title: n,
          url: `https://example.com/${ctx.unique(n)}`,
        });
      const [a, b, c] = [await mk('a'), await mk('b'), await mk('c')] as [
        BookmarkNode,
        BookmarkNode,
        BookmarkNode,
      ];
      const removed = new Set<string>();
      ctx.cleanup(api.bookmarks.onRemoved((id) => removed.add(id)));
      await api.bookmarks.remove(b.id);
      await api.bookmarks.remove(c.id);
      await api.bookmarks.remove(a.id);
      await ctx.waitFor(() => removed.size >= 3, 'expected three onRemoved events');
      assert.deepEqual([...removed].sort(), [a.id, b.id, c.id].sort());
      assert.deepEqual(await api.bookmarks.getChildren(folder.id), []);
    },
  },
  {
    name: 'bookmarks.create without a parent lands in Other bookmarks',
    async run(api, assert, ctx) {
      const other = await getOtherBookmarksId(api);
      const node = await api.bookmarks.create({
        title: ctx.unique('noparent'),
        url: `https://example.com/${ctx.unique('np')}`,
      });
      ctx.cleanup(() => api.bookmarks.remove(node.id));
      assert.equal(node.parentId, other);
    },
  },
  {
    name: 'bookmarks.create rejects relative URLs, and accepts javascript: and data: (as real Chrome does)',
    async run(api, assert, ctx) {
      const folder = await newFolder(api, ctx);
      await assert.rejects(
        api.bookmarks.create({ parentId: folder.id, title: 'x', url: '/relative/path' }),
        /Invalid URL/
      );
      assert.deepEqual(await api.bookmarks.getChildren(folder.id), [], 'nothing was created');
      for (const url of ['javascript:alert(1)', 'data:text/plain,hi']) {
        const node = await api.bookmarks.create({ parentId: folder.id, title: 'x', url });
        assert.equal(node.url, url);
      }
    },
  },
  {
    name: 'bookmarks.getChildren on a URL bookmark resolves to an empty list',
    async run(api, assert, ctx) {
      const folder = await newFolder(api, ctx);
      const node = await api.bookmarks.create({
        parentId: folder.id,
        title: 'leaf',
        url: `https://example.com/${ctx.unique('leaf')}`,
      });
      assert.deepEqual(await api.bookmarks.getChildren(node.id), []);
    },
  },
  {
    name: 'bookmarks.onCreated and onMoved deliver the node and the old and new place',
    async run(api, assert, ctx) {
      const a = await newFolder(api, ctx, 'a');
      const b = await newFolder(api, ctx, 'b');
      const created: BookmarkNode[] = [];
      const moved: Array<{ id: string; parentId: string; oldParentId: string; oldIndex: number }> =
        [];
      ctx.cleanup(api.bookmarks.onCreated((_id, node) => created.push(node)));
      ctx.cleanup(
        api.bookmarks.onMoved((id, info) =>
          moved.push({
            id,
            parentId: info.parentId,
            oldParentId: info.oldParentId,
            oldIndex: info.oldIndex,
          })
        )
      );
      const url = `https://example.com/${ctx.unique('cm')}`;
      const node = await api.bookmarks.create({ parentId: a.id, title: 'Made', url });
      await ctx.waitFor(() => created.some((n) => n.id === node.id), 'onCreated never fired');
      const seen = created.find((n) => n.id === node.id);
      assert.equal(seen?.url, url);
      assert.equal(seen?.title, 'Made');
      assert.equal(seen?.parentId, a.id);

      await api.bookmarks.move(node.id, { parentId: b.id });
      await ctx.waitFor(() => moved.some((m) => m.id === node.id), 'onMoved never fired');
      const m = moved.find((x) => x.id === node.id);
      assert.equal(m?.parentId, b.id);
      assert.equal(m?.oldParentId, a.id);
      assert.equal(m?.oldIndex, 0);
      assert.equal((await api.bookmarks.get(node.id)).parentId, b.id);
    },
  },
  {
    name: 'bookmarks.onImportBegan and onImportEnded can be subscribed to and unsubscribed from',
    async run(api, assert) {
      // Chrome fires them only around a real bookmark import, which a test cannot start.
      const off = [api.bookmarks.onImportBegan(() => undefined)];
      off.push(api.bookmarks.onImportEnded(() => undefined));
      for (const f of off) assert.equal(typeof f, 'function');
      for (const f of off) f();
    },
  },
  {
    name: 'storage areas are isolated from each other',
    async run(api, assert, ctx) {
      const key = ctx.unique('iso');
      ctx.cleanup(() => api.storage.local.remove(key));
      ctx.cleanup(() => api.storage.session.remove(key));
      ctx.cleanup(() => api.storage.sync.remove(key));
      await api.storage.local.set({ [key]: 'local-value' });
      assert.deepEqual(await api.storage.session.get(key), {}, 'session does not see local');
      assert.deepEqual(await api.storage.sync.get(key), {}, 'sync does not see local');
      await api.storage.session.set({ [key]: { n: 1 } });
      await api.storage.sync.set({ [key]: ['s'] });
      assert.deepEqual(await api.storage.local.get(key), { [key]: 'local-value' });
      assert.deepEqual(await api.storage.session.get(key), { [key]: { n: 1 } });
      assert.deepEqual(await api.storage.sync.get(key), { [key]: ['s'] });
      await api.storage.local.remove(key);
      assert.deepEqual(await api.storage.local.get(key), {});
      assert.deepEqual(
        await api.storage.sync.get(key),
        { [key]: ['s'] },
        'remove affects one area'
      );
    },
  },
  {
    name: 'storage.get returns only the keys that exist',
    async run(api, assert, ctx) {
      const a = ctx.unique('present');
      const b = ctx.unique('absent');
      ctx.cleanup(() => api.storage.local.remove(a));
      await api.storage.local.set({ [a]: 1 });
      assert.deepEqual(await api.storage.local.get([a, b]), { [a]: 1 });
    },
  },
  {
    name: 'storage.sync rejects an item over 8 KB and writes nothing',
    async run(api, assert, ctx) {
      const key = ctx.unique('big');
      ctx.cleanup(() => api.storage.sync.remove(key));
      await assert.rejects(api.storage.sync.set({ [key]: 'x'.repeat(9000) }), /kQuotaBytesPerItem/);
      assert.deepEqual(
        await api.storage.sync.get(key),
        {},
        'rejected write is not partially applied'
      );
      await api.storage.sync.set({ [key]: 'x'.repeat(8000) });
      assert.equal(
        ((await api.storage.sync.get(key))[key] as string).length,
        8000,
        'under the limit is fine'
      );
    },
  },
  {
    name: 'storage.sync counts UTF-8 bytes of key plus JSON value, not characters',
    async run(api, assert, ctx) {
      const key = ctx.unique('utf8');
      ctx.cleanup(() => api.storage.sync.remove(key));
      const keyBytes = new TextEncoder().encode(key).length;
      // '€' is 3 bytes in UTF-8; the JSON string adds 2 quote bytes.
      const fits = Math.floor((8192 - keyBytes - 2) / 3);
      const justUnder = '€'.repeat(fits);
      const justOver = '€'.repeat(fits + 1);
      assert.ok(justOver.length < 8192, 'by character count both would fit');
      await api.storage.sync.set({ [key]: justUnder });
      assert.equal(((await api.storage.sync.get(key))[key] as string).length, fits);
      await assert.rejects(api.storage.sync.set({ [key]: justOver }), /kQuotaBytesPerItem/);
      assert.equal(
        ((await api.storage.sync.get(key))[key] as string).length,
        fits,
        'the rejected write left the old value'
      );
    },
  },
  {
    name: 'storage.sync rejects once the 100 KB total is exceeded',
    async run(api, assert, ctx) {
      const prefix = ctx.unique('fill');
      const keys: string[] = [];
      ctx.cleanup(() => api.storage.sync.remove(keys));
      // 8000-byte values: 12 of them are 96 KB (fits), the 13th pushes past 102 400 bytes.
      for (let i = 0; i < 12; i += 1) {
        const key = `${prefix}-${i}`;
        keys.push(key);
        await api.storage.sync.set({ [key]: 'x'.repeat(8000) });
      }
      const overflow = `${prefix}-over`;
      keys.push(overflow);
      await assert.rejects(
        api.storage.sync.set({ [overflow]: 'x'.repeat(8000) }),
        /kQuotaBytes(?!PerItem)/
      );
      assert.deepEqual(await api.storage.sync.get(overflow), {});
    },
  },
  {
    name: 'alarms: create then clear resolves true; clearing an unknown alarm resolves false',
    async run(api, assert, ctx) {
      const name = ctx.unique('alarm');
      await api.alarms.create(name, { delayInMinutes: 60 });
      ctx.cleanup(() => api.alarms.clear(name));
      assert.equal(await api.alarms.clear(name), true);
      assert.equal(await api.alarms.clear(name), false);
    },
  },
  {
    name: 'alarms: get returns the alarm with its period, and undefined once cleared or never created',
    async run(api, assert, ctx) {
      const name = ctx.unique('alarm-get');
      assert.equal(await api.alarms.get(name), undefined);
      await api.alarms.create(name, { delayInMinutes: 45, periodInMinutes: 45 });
      ctx.cleanup(() => api.alarms.clear(name));
      const alarm = await api.alarms.get(name);
      assert.equal(alarm?.name, name);
      assert.equal(alarm?.periodInMinutes, 45);
      assert.ok(
        (alarm?.scheduledTime ?? 0) > Date.now() + 40 * 60_000,
        'scheduled about 45 minutes ahead'
      );
      // Creating again with the same name replaces it.
      await api.alarms.create(name, { delayInMinutes: 90, periodInMinutes: 90 });
      assert.equal((await api.alarms.get(name))?.periodInMinutes, 90);
      await api.alarms.clear(name);
      assert.equal(await api.alarms.get(name), undefined);
    },
  },
  {
    name: 'storage.onChanged reports the old and new value of a changed key, and a removal',
    async run(api, assert, ctx) {
      const key = ctx.unique('changed');
      const seen: Array<{ area: string; oldValue?: unknown; newValue?: unknown }> = [];
      const off = api.storage.onChanged((changes, area) => {
        const change = changes[key];
        if (change) seen.push({ area, ...change });
      });
      ctx.cleanup(() => off());
      ctx.cleanup(() => api.storage.local.remove(key));
      await api.storage.local.set({ [key]: 'one' });
      await ctx.waitFor(() => seen.length === 1, 'no change event for the first write');
      await api.storage.local.set({ [key]: 'two' });
      await ctx.waitFor(() => seen.length === 2, 'no change event for the second write');
      await api.storage.local.remove(key);
      await ctx.waitFor(() => seen.length === 3, 'no change event for the removal');
      assert.deepEqual(seen, [
        { area: 'local', newValue: 'one' },
        { area: 'local', oldValue: 'one', newValue: 'two' },
        { area: 'local', oldValue: 'two' },
      ]);
    },
  },
  {
    name: 'tabs: a normal tab is not audible and not incognito',
    async run(api, assert, ctx) {
      const tab = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('quiet')), active: false });
      assert.equal(tab.audible ?? false, false);
      assert.equal(tab.incognito, false);
    },
  },
  {
    name: 'tabGroups: tabs.group, tabGroups.get, update, query, and tabs.ungroup',
    async run(api, assert, ctx) {
      const a = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('tg-a')), active: false });
      const b = await newTab(api, ctx, {
        windowId: a.windowId,
        url: ctx.pageUrl(ctx.unique('tg-b')),
        active: false,
      });
      assert.equal(a.groupId, TAB_GROUP_ID_NONE);

      const groupId = await api.tabs.group({ tabIds: [a.id, b.id] });
      assert.ok(groupId !== TAB_GROUP_ID_NONE, 'group id is assigned');
      assert.equal((await api.tabs.get(a.id)).groupId, groupId);
      assert.equal((await api.tabs.get(b.id)).groupId, groupId);

      const initial = await api.tabGroups.get(groupId);
      assert.equal(initial.id, groupId);
      assert.equal(initial.windowId, a.windowId);
      assert.equal(initial.collapsed, false);

      const title = ctx.unique('Group');
      const updated = await api.tabGroups.update(groupId, {
        title,
        color: 'purple',
        collapsed: true,
      });
      assert.equal(updated.title, title);
      assert.equal(updated.color, 'purple');
      assert.equal(updated.collapsed, true);

      const matched = await api.tabGroups.query({
        windowId: a.windowId,
        title,
        color: 'purple',
        collapsed: true,
      });
      assert.equal(matched.length, 1);
      assert.equal(matched[0]?.id, groupId);

      const mismatched = await api.tabGroups.query({ windowId: a.windowId, color: 'red' });
      assert.ok(!mismatched.some((g) => g.id === groupId));

      await api.tabs.ungroup(a.id);
      assert.equal((await api.tabs.get(a.id)).groupId, TAB_GROUP_ID_NONE);
      assert.equal((await api.tabs.get(b.id)).groupId, groupId);
      assert.equal((await api.tabGroups.get(groupId)).id, groupId);

      await api.tabs.ungroup([b.id]);
      assert.equal((await api.tabs.get(b.id)).groupId, TAB_GROUP_ID_NONE);
      await assert.rejects(api.tabGroups.get(groupId), /No group with id/i);
    },
  },
  {
    name: 'tabGroups.get on a missing id rejects',
    async run(api, assert) {
      await assert.rejects(api.tabGroups.get(MISSING_TAB_ID), /No group with id/i);
    },
  },
  {
    name: 'tabGroups: adding a tab to an existing group keeps metadata and closing the last tab removes the group',
    async run(api, assert, ctx) {
      const a = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('tg-k1')), active: false });
      const b = await newTab(api, ctx, {
        windowId: a.windowId,
        url: ctx.pageUrl(ctx.unique('tg-k2')),
        active: false,
      });
      const groupId = await api.tabs.group({ tabIds: [a.id] });
      const title = ctx.unique('Keep');
      await api.tabGroups.update(groupId, { title, color: 'cyan' });

      const joinedId = await api.tabs.group({ tabIds: b.id, groupId });
      assert.equal(joinedId, groupId);
      const group = await api.tabGroups.get(groupId);
      assert.equal(group.title, title);
      assert.equal(group.color, 'cyan');
      assert.equal((await api.tabs.get(b.id)).groupId, groupId);

      await api.tabs.remove([a.id, b.id]);
      await ctx.waitFor(
        () =>
          api.tabGroups.get(groupId).then(
            () => false,
            () => true
          ),
        'empty group was not removed after closing its tabs'
      );
    },
  },
  {
    name: 'tabGroups: pinning a grouped tab ungroups it, empty group is removed, and tabs.group unpins a pinned tab',
    async run(api, assert, ctx) {
      const a = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('tg-pin')), active: false });
      const groupId = await api.tabs.group({ tabIds: [a.id] });
      assert.equal((await api.tabs.get(a.id)).groupId, groupId);

      await api.tabs.update(a.id, { pinned: true });
      await ctx.waitFor(
        async () => (await api.tabs.get(a.id)).groupId === TAB_GROUP_ID_NONE,
        'pinning did not ungroup the tab'
      );
      await ctx.waitFor(
        () =>
          api.tabGroups.get(groupId).then(
            () => false,
            () => true
          ),
        'empty group remained after pinning its only tab'
      );

      const regroupedId = await api.tabs.group({ tabIds: [a.id] });
      assert.ok(regroupedId !== TAB_GROUP_ID_NONE, 'regrouped pinned tab gets a group id');
      await ctx.waitFor(async () => {
        const tab = await api.tabs.get(a.id);
        return tab.pinned === false && tab.groupId === regroupedId;
      }, 'grouping a pinned tab did not unpin and group it');
    },
  },
  {
    name: 'tabGroups: grouping the sole tab of another window into an existing group closes the emptied window',
    async run(api, assert, ctx) {
      const hostTab = await newTab(api, ctx, {
        url: ctx.pageUrl(ctx.unique('tg-host')),
        active: false,
      });
      const groupId = await api.tabs.group({ tabIds: [hostTab.id] });

      const soloWin = await api.windows.create({
        url: ctx.pageUrl(ctx.unique('tg-solo')),
        focused: false,
      });
      ctx.cleanup(() => api.windows.remove(soloWin.id));
      const [soloTab] = await api.tabs.query({ windowId: soloWin.id });
      assert.ok(soloTab, 'new window has a tab');
      await loaded(api, ctx, (soloTab as Tab).id);

      const movedGroupId = await api.tabs.group({ tabIds: [(soloTab as Tab).id], groupId });
      assert.equal(movedGroupId, groupId);
      ctx.cleanup(() => api.tabs.remove((soloTab as Tab).id));

      const moved = await api.tabs.get((soloTab as Tab).id);
      assert.equal(moved.windowId, hostTab.windowId);
      assert.equal(moved.groupId, groupId);
      await ctx.waitFor(
        () =>
          api.windows.get(soloWin.id).then(
            () => false,
            () => true
          ),
        'emptied window did not close after moving its sole tab into another window group'
      );
    },
  },
  {
    name: 'windows.getAll lists a created normal window, not incognito',
    async run(api, assert, ctx) {
      const win = await api.windows.create({ url: ctx.pageUrl(ctx.unique('ga')), focused: false });
      ctx.cleanup(() => api.windows.remove(win.id));
      const all = await api.windows.getAll();
      const found = all.find((w) => w.id === win.id);
      assert.ok(found, 'the new window is listed');
      assert.equal(found?.type, 'normal');
      assert.equal(found?.incognito, false);
      assert.ok(typeof found?.focused === 'boolean');
    },
  },
  {
    name: 'tabGroups.move moves a whole group in either direction; the index counts the tabs outside it',
    async run(api, assert, ctx) {
      const { ids } = await groupedWindow(api, ctx, 5, [1, 2]);
      const order = async (): Promise<number[]> => {
        const tabs = await api.tabs.query({
          windowId: (await api.tabs.get(ids[0] as number)).windowId,
        });
        return tabs.map((t) => ids.indexOf(t.id));
      };
      const gid = (await api.tabs.get(ids[1] as number)).groupId as number;
      await api.tabGroups.move(gid, { index: 2 });
      assert.deepEqual(await order(), [0, 3, 1, 2, 4], 'moving right: first tab lands at index 2');
      await api.tabGroups.move(gid, { index: 0 });
      assert.deepEqual(await order(), [1, 2, 0, 3, 4], 'moving left to the front');
      await api.tabGroups.move(gid, { index: -1 });
      assert.deepEqual(await order(), [0, 3, 4, 1, 2], 'index -1 is the end');
      assert.equal((await api.tabs.get(ids[1] as number)).groupId, gid, 'members stay grouped');
      assert.equal((await api.tabs.get(ids[2] as number)).groupId, gid, 'members stay grouped');
      await assert.rejects(api.tabGroups.move(MISSING_TAB_ID, { index: 0 }), /No group with id/i);
    },
  },
  {
    name: 'tabs.move between two tabs of a group joins it; at its edge or away from it, it does not',
    async run(api, assert, ctx) {
      const { ids } = await groupedWindow(api, ctx, 5, [1, 2]);
      const [a, b, c, d, e] = ids as [number, number, number, number, number];
      const gid = (await api.tabs.get(b)).groupId as number;
      // d to the group's start edge: stays ungrouped.
      await api.tabs.move(d, { index: 1 });
      assert.equal((await api.tabs.get(d)).groupId, TAB_GROUP_ID_NONE, 'edge: not joined');
      // e between b and c (strictly inside): joins.
      const inside = (await api.tabs.get(b)).index + 1;
      await api.tabs.move(e, { index: inside });
      assert.equal((await api.tabs.get(e)).groupId, gid, 'inside: joined');
      // b (grouped) moved to the very front, away from the group: leaves it.
      await api.tabs.move(b, { index: 0 });
      assert.equal((await api.tabs.get(b)).groupId, TAB_GROUP_ID_NONE, 'away: left the group');
      assert.equal((await api.tabs.get(c)).groupId, gid);
      assert.equal((await api.tabs.get(a)).groupId, TAB_GROUP_ID_NONE);
    },
  },
  {
    name: 'tabs.create at an index: strictly inside a group joins it; at its edges, it does not',
    async run(api, assert, ctx) {
      const { windowId, ids } = await groupedWindow(api, ctx, 4, [1, 2]);
      const gid = (await api.tabs.get(ids[1] as number)).groupId as number;
      const make = async (index: number) => {
        const t = await api.tabs.create({
          windowId,
          index,
          url: ctx.pageUrl(ctx.unique('ci')),
          active: false,
        });
        ctx.cleanup(() => api.tabs.remove(t.id).catch(() => undefined));
        return api.tabs.get(t.id);
      };
      // Real Chrome (143): a tab created strictly between two members of a group joins it, the
      // same rule as `tabs.move`. Reopen paths therefore must not pass an `index` that falls
      // inside a group the tab does not belong to.
      assert.equal((await make(1)).groupId, TAB_GROUP_ID_NONE, 'the start edge: not joined');
      // The group is now at indexes 2..3 (the new tab took index 1, before it).
      const inside = await make(3);
      assert.equal(inside.groupId, gid, 'strictly inside: joined');
      assert.equal(inside.index, 3, 'and it sits at that index');
      const members = (await api.tabs.query({ windowId })).filter((t) => t.groupId === gid);
      const after = Math.max(...members.map((t) => t.index)) + 1;
      assert.equal((await make(after)).groupId, TAB_GROUP_ID_NONE, 'the end edge: not joined');
    },
  },
  {
    name: 'tabs.group: tabs that are not next to each other end up in one contiguous run, and joining a group keeps it contiguous',
    async run(api, assert, ctx) {
      // Five tabs, group tabs 0 and 3 (not adjacent), then add tab 4 to that group.
      const { windowId, ids } = await groupedWindow(api, ctx, 5, []);
      const [a, , , d, e] = ids as [number, number, number, number, number];
      const gid = await api.tabs.group({ tabIds: [a, d], createProperties: { windowId } });
      const contiguous = async (group: number): Promise<number[]> => {
        const tabs = await api.tabs.query({ windowId });
        const at = tabs.filter((t) => t.groupId === group).map((t) => t.index);
        return at.sort((x, y) => x - y);
      };
      const first = await contiguous(gid);
      assert.equal(first.length, 2);
      assert.equal((first[1] as number) - (first[0] as number), 1, 'the two members are adjacent');
      await api.tabs.group({ tabIds: e, groupId: gid });
      const second = await contiguous(gid);
      assert.equal(second.length, 3);
      assert.equal(
        (second[2] as number) - (second[0] as number),
        2,
        'a joined tab sits inside the group, not apart from it'
      );
    },
  },
  {
    name: 'tabGroups.onUpdated reports the new state when a group is collapsed, and stops after unsubscribing',
    async run(api, assert, ctx) {
      const { ids } = await groupedWindow(api, ctx, 3, [0, 1]);
      const gid = (await api.tabs.get(ids[0] as number)).groupId as number;
      const seen: Array<{ id: number; collapsed: boolean }> = [];
      const off = api.tabGroups.onUpdated((g) => seen.push({ id: g.id, collapsed: g.collapsed }));
      await api.tabGroups.update(gid, { collapsed: true });
      await ctx.waitFor(
        () => seen.some((s) => s.id === gid && s.collapsed),
        'no onUpdated for the collapse'
      );
      off();
      const count = seen.length;
      await api.tabGroups.update(gid, { collapsed: false });
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(seen.length, count, 'an unsubscribed listener hears nothing');
    },
  },
  {
    name: 'permissions.contains: an install-time permission is held, the optional notifications permission is not until requested; notifications.create then rejects',
    async run(api, assert) {
      // `permissions.request` needs a user gesture, so only `contains` (and the refusal that
      // follows from not holding the grant) can be pinned here. The grant flow itself is checked
      // by hand (manual-testing-inbox/tagged-m2b-groups.md).
      assert.equal(await api.permissions.contains({ permissions: ['tabs'] }), true);
      assert.equal(await api.permissions.contains({ permissions: ['tabs', 'tabGroups'] }), true);
      assert.equal(await api.permissions.contains({ permissions: ['notifications'] }), false);
      assert.equal(
        await api.permissions.contains({ permissions: ['tabs', 'notifications'] }),
        false,
        'all of them, not any'
      );
      await assert.rejects(api.notifications.create('contract-n', { title: 't', message: 'm' }));
      assert.equal(await api.notifications.clear('contract-n'), false);
    },
  },
  {
    name: 'permissions.contains reports optional host permissions by origin (M3 profiles); none are held',
    async run(api, assert) {
      // The manifest lists `http://localhost/*` and `http://127.0.0.1/*` as OPTIONAL host
      // permissions (§7.2): they are never held until the person allows them, so `contains`
      // answers false for them and for the optional `cookies` permission.
      assert.equal(await api.permissions.contains({ origins: ['http://localhost/*'] }), false);
      assert.equal(await api.permissions.contains({ origins: ['http://127.0.0.1/*'] }), false);
      assert.equal(await api.permissions.contains({ permissions: ['cookies'] }), false);
      // A held install-time permission still reports true when asked for alongside a missing one.
      assert.equal(
        await api.permissions.contains({ permissions: ['tabs'], origins: ['http://localhost/*'] }),
        false,
        'all of them, not any'
      );
      assert.equal(await api.permissions.contains({ permissions: ['tabs'] }), true);
    },
  },
  {
    name: 'cookies.getAll, set and remove reject while the optional cookies permission is not held',
    async run(api, assert, ctx) {
      // Same shape as notifications: the API does not exist until the grant, so the refusal is
      // what both the fake and real Chrome must answer with (the grant itself needs a gesture).
      const url = ctx.pageUrl(ctx.unique('ck'));
      await assert.rejects(api.cookies.getAll({ url }), /cookie/i, 'reading rejects too');
      await assert.rejects(api.cookies.set({ url, name: 'contract-ck', value: 'v' }), /cookie/i);
      await assert.rejects(
        api.cookies.remove({ url, name: 'contract-ck' }),
        /cookie/i,
        'remove rejects too'
      );
    },
  },
  {
    name: 'tabs.reload loads the same address again, and rejects for a tab that is gone',
    async run(api, assert, ctx) {
      // With a `#`, `tabs.update` to the same address would only move within the page.
      const url = `${ctx.pageUrl(ctx.unique('rl'))}#part`;
      const tab = await newTab(api, ctx, { url, active: true });
      let loads = 0;
      const off = api.tabs.onUpdated((id, change) => {
        if (id === tab.id && change.status === 'complete') loads += 1;
      });
      try {
        await api.tabs.reload(tab.id);
        await ctx.waitFor(() => loads >= 1, 'the page never loaded again');
        assert.equal((await api.tabs.get(tab.id)).url, url);
      } finally {
        off();
      }
      await assert.rejects(api.tabs.reload(987_654_321));
    },
  },
  {
    name: 'tabs.update autoDiscardable: new tabs are discardable, false sticks and true restores it',
    async run(api, assert, ctx) {
      const tab = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('ad')), active: false });
      assert.equal(tab.autoDiscardable, true, 'a new tab is auto-discardable');
      const off = await api.tabs.update(tab.id, { autoDiscardable: false });
      assert.equal(off.autoDiscardable, false);
      assert.equal((await api.tabs.get(tab.id)).autoDiscardable, false, 'stored, not just echoed');
      const on = await api.tabs.update(tab.id, { autoDiscardable: true });
      assert.equal(on.autoDiscardable, true);
      assert.equal((await api.tabs.get(tab.id)).autoDiscardable, true);
    },
  },
  {
    name: 'tabs.update muted: new tabs are not muted, true sticks and false restores it',
    async run(api, assert, ctx) {
      const tab = await newTab(api, ctx, { url: ctx.pageUrl(ctx.unique('mute')), active: false });
      assert.equal(tab.muted === true, false, 'a new tab is not muted');
      const on = await api.tabs.update(tab.id, { muted: true });
      assert.equal(on.muted, true);
      assert.equal((await api.tabs.get(tab.id)).muted, true, 'stored, not just echoed');
      const off = await api.tabs.update(tab.id, { muted: false });
      assert.equal(off.muted, false);
      assert.equal((await api.tabs.get(tab.id)).muted, false);
    },
  },
  {
    name: 'alarms: a 30 second periodic alarm is accepted (the minimum period) and keeps its period',
    async run(api, assert, ctx) {
      const name = ctx.unique('alarm-30s');
      await api.alarms.create(name, { delayInMinutes: 0.5, periodInMinutes: 0.5 });
      ctx.cleanup(() => api.alarms.clear(name));
      const alarm = await api.alarms.get(name);
      assert.equal(
        alarm?.periodInMinutes,
        0.5,
        'the 30 s period is kept, not rounded up to a minute'
      );
    },
  },
  {
    name: 'system.memory.getInfo reports a positive capacity and an available amount within it',
    async run(api, assert) {
      const info = await api.system.memory.getInfo();
      assert.ok(Number.isFinite(info.capacity) && info.capacity > 256 * 1024 * 1024, 'capacity');
      assert.ok(
        Number.isFinite(info.availableCapacity) &&
          info.availableCapacity > 0 &&
          info.availableCapacity <= info.capacity,
        'available is within the capacity'
      );
    },
  },
  {
    name: 'system.cpu.getInfo reports per-processor usage, and the counters never go backwards',
    async run(api, assert) {
      const first = await api.system.cpu.getInfo();
      assert.ok(first.processors.length >= 1, 'at least one processor');
      for (const p of first.processors) {
        const { user, kernel, idle, total } = p.usage;
        for (const n of [user, kernel, idle, total]) assert.ok(Number.isFinite(n) && n >= 0);
        assert.ok(total >= idle, 'total includes idle');
        assert.ok(total >= user + kernel, 'total includes user and kernel');
      }
      const second = await api.system.cpu.getInfo();
      assert.equal(second.processors.length, first.processors.length);
      const sum = (r: typeof first) => r.processors.reduce((a, p) => a + p.usage.total, 0);
      assert.ok(sum(second) >= sum(first), 'cumulative totals only grow');
    },
  },
  {
    name: 'offscreen: one document at a time; a second create and a close with none both reject',
    async run(api, assert, ctx) {
      // The product's battery check opens one at startup (the default settings watch the battery),
      // and the page's own report can recreate one as fast as we close it. So this never assumes an
      // empty slot: it asserts the one-document rule and that create/close work at all.
      const settle = async () => {
        for (let i = 0; i < 20; i += 1) {
          if (!(await api.offscreen.hasDocument())) return true;
          await api.offscreen.closeDocument().catch(() => undefined);
          await new Promise((r) => setTimeout(r, 50));
        }
        return !(await api.offscreen.hasDocument());
      };
      await settle();
      await api.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['BATTERY_STATUS'],
        justification: 'Contract test: read the battery state.',
      });
      ctx.cleanup(() => api.offscreen.closeDocument());
      assert.equal(await api.offscreen.hasDocument(), true, 'created');
      await assert.rejects(
        api.offscreen.createDocument({
          url: 'offscreen.html',
          reasons: ['BATTERY_STATUS'],
          justification: 'Contract test: a second one.',
        }),
        /single offscreen document/i
      );
      await api.offscreen.closeDocument();
      assert.equal(await api.offscreen.hasDocument(), false, 'closed');
      await assert.rejects(api.offscreen.closeDocument(), /no .*offscreen|no current/i);
    },
  },
  {
    name: 'runtime.sendMessageToExtension to an extension that is not installed rejects promptly',
    async run(api, assert) {
      const started = Date.now();
      await assert.rejects(
        api.runtime.sendMessageToExtension('a'.repeat(32), { type: 'tagged-ping' }),
        /Receiving end does not exist|Could not establish connection|not installed|invalid/i
      );
      assert.ok(Date.now() - started < 3000, 'a missing extension must not make a caller wait');
    },
  },
];

/**
 * Registers the contract under `describe(name)` in whichever framework `harness` wraps.
 * `makeApi` is called per case, so each case starts from the state `makeApi` gives it (a fresh
 * fake, or the real adapter).
 */
export function runChromeApiContract(
  name: string,
  makeApi: () => ChromeApi | Promise<ChromeApi>,
  harness: TestHarness,
  sites?: ContractSites
): void {
  harness.describe(`ChromeApi contract: ${name}`, () => {
    for (const c of chromeApiContractCases) {
      harness.it(c.name, async () => {
        const api = await makeApi();
        const { ctx, teardown } = createContext(sites);
        try {
          await c.run(api, createAssert(), ctx);
        } finally {
          await teardown();
        }
      });
    }
  });
}
