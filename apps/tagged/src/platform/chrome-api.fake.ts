import type { TagColor } from '../domain/db';
import {
  type Alarm,
  type AlarmInfo,
  BOOKMARKS_ROOT_ID,
  type BookmarkNode,
  type BrowserWindow,
  type ChromeApi,
  type Cookie,
  type Device,
  type DisplayInfo,
  type ExtensionInfo,
  type OmniboxDisposition,
  type OmniboxSuggestResult,
  OTHER_BOOKMARKS_FALLBACK_ID,
  type SiteDataType,
  SPLIT_VIEW_ID_NONE,
  type StorageArea,
  type StorageAreaName,
  type StorageChange,
  type Subscribe,
  TAB_GROUP_ID_NONE,
  type Tab,
  type TabChangeInfo,
  type TabCreateProps,
  type TabGroup,
  type TabGroupQuery,
  type TabGroupUpdateProps,
  type TabQuery,
  WINDOW_ID_NONE,
} from './chrome-api';
import { isValidMatchPattern, matchesMatchPattern } from './match-pattern';

/**
 * In-memory ChromeApi with Chrome-like semantics, for L1/L2 tests. Behaviour is pinned to the
 * real thing by the contract suite (`chrome-api.contract.ts`). The `fake` handle adds test-only
 * controls: an ordered operation log, one-shot failure injection, and seeding helpers.
 */

export const SYNC_QUOTA_BYTES = 102_400;
export const SYNC_QUOTA_BYTES_PER_ITEM = 8_192;
export const SYNC_MAX_ITEMS = 512;

type TabMethod =
  | 'reload'
  | 'query'
  | 'get'
  | 'create'
  | 'update'
  | 'remove'
  | 'move'
  | 'group'
  | 'ungroup'
  | 'discard';
type TabGroupMethod = 'get' | 'query' | 'update' | 'move';
type WindowMethod = 'get' | 'getAll' | 'create' | 'update' | 'remove';
type BookmarkMethod =
  | 'get'
  | 'getChildren'
  | 'create'
  | 'update'
  | 'move'
  | 'remove'
  | 'removeTree'
  | 'search';
type StorageMethod = 'get' | 'set' | 'remove';

/** Names accepted by `failNext`. */
export type FakeMethod =
  | `tabs.${TabMethod}`
  | `tabGroups.${TabGroupMethod}`
  | `windows.${WindowMethod}`
  | `bookmarks.${BookmarkMethod}`
  | 'tabs.sendMessage'
  | 'scripting.executeScript'
  | 'scripting.insertCSS'
  | 'scripting.removeCSS'
  | 'management.getAll'
  | 'management.get'
  | 'management.setEnabled'
  | 'browsingData.remove'
  | 'action.openPopup'
  | 'action.setBadgeText'
  | 'action.getBadgeText'
  | 'action.setBadgeBackgroundColor'
  | 'action.setTitle'
  | 'action.getTitle'
  | `storage.${StorageAreaName}.${StorageMethod}`
  | 'alarms.get'
  | 'alarms.create'
  | 'alarms.clear'
  | 'system.memory.getInfo'
  | 'system.cpu.getInfo'
  | 'system.display.getInfo'
  | 'tabs.createSplit'
  | 'tabs.unsplit'
  | 'offscreen.createDocument'
  | 'offscreen.closeDocument'
  | 'offscreen.hasDocument';

export interface LogEntry {
  readonly seq: number;
  /** An API call (`tabs.remove`), or an event delivery (`event:tabs.onRemoved`). */
  readonly op: string;
  outcome: 'ok' | 'failed';
  readonly detail?: unknown;
}

export interface FakeControls {
  /** Everything that happened, in order. Reads are logged too (so tests can see a verify step). */
  readonly log: readonly LogEntry[];
  /** Successful operations only, as `op` strings, in order. */
  ops(): string[];
  clearLog(): void;
  /**
   * Make a call to `method` reject with `error` (one-shot, FIFO per method). `skip` lets that many
   * calls through first, to hit a later call (e.g. the verify `bookmarks.get` after an earlier one).
   */
  failNext(method: FakeMethod, error?: Error | string, options?: { skip?: number }): void;
  /**
   * Run `fn` just before a call to `method` executes (after `skip` calls pass), once. Lets a test
   * change the world mid-operation, e.g. navigate a tab between a stash's bookmark and its close.
   */
  beforeCall(method: FakeMethod, fn: () => void | Promise<void>, options?: { skip?: number }): void;
  /** Finish a tab's pending navigation: `url` becomes the pending URL, status `complete`. */
  completeLoad(tabId: number): void;
  /**
   * The tab's page has a `beforeunload` handler: `tabs.remove` does not settle until the dialog is
   * answered, and after Cancel never settles at all. A second `tabs.remove` while the dialog is
   * open closes the tab (both as real Chrome).
   */
  askBeforeClose(tabId: number): void;
  /** Answer the open dialog. `leave` closes the tab and settles the call; `cancel` does nothing. */
  answerClose(tabId: number, answer: 'leave' | 'cancel'): void;
  /** Create a tab with a known title (the page title is not settable through the real API). */
  addTab(props?: TabCreateProps & { title?: string; loading?: boolean; favIconUrl?: string }): Tab;
  /** `type` makes a popup or app window (default `normal`); bounds default to a 1280x720 screen rect. */
  addWindow(props?: {
    focused?: boolean;
    type?: string;
    left?: number;
    top?: number;
    width?: number;
    height?: number;
  }): BrowserWindow;
  setTabTitle(tabId: number, title: string): void;
  /** The page swaps its icon (fires `tabs.onUpdated` with `favIconUrl`). */
  setTabFavicon(tabId: number, favIconUrl: string): void;
  /** Emits a same-document SPA history update (`changeInfo.url` without `status: 'loading'`). */
  pushStateUrl(tabId: number, url: string): void;
  /** Grant or revoke simulated `activeTab` scripting access for a tab (ungranted by default, matching Chrome). */
  grantActiveTab(tabId: number): void;
  revokeActiveTab(tabId: number): void;
  /** Swap a tab for a new one in the same place (as a prerender swap does); fires `tabs.onReplaced`. */
  replaceTab(tabId: number): Tab;
  /** Group `tabIds` directly in tests without logging API calls, optionally setting `shared`. */
  addGroup(
    tabIds: number | number[],
    props?: { title?: string; color?: TagColor; collapsed?: boolean; shared?: boolean }
  ): TabGroup;
  /** Toggle `shared` on an existing fake tab group. */
  setGroupShared(groupId: number, shared: boolean): void;
  /** What `sessions.getDevices` returns once the permission is granted. */
  setDevices(devices: Device[]): void;
  /** What `permissions.request` answers (the person's choice in the prompt). Default: granted. */
  setPermissionAnswer(grant: boolean): void;
  /**
   * Grant or revoke a permission directly (as the browser's own settings page can). A value that
   * is a match pattern (`http://localhost/*`, `<all_urls>`) grants or revokes that HOST
   * permission instead of a named one (M3 profiles).
   */
  setPermission(name: string, granted: boolean): void;
  /** Every cookie `cookies.set` has stored, for assertions (M3 profiles). */
  readonly cookies: { all(): Array<{ url: string; name: string; value: string }> };
  /**
   * Whether the browser has `tabs.createSplit` (Chrome 155+, §7.15): `'absent'` (default, so
   * feature detection fails), `'ok'` (validates Chrome's adjacency rules), or `'throws'` (the
   * method exists but always refuses, for the fallback branch).
   */
  setCreateSplit(mode: 'absent' | 'ok' | 'throws'): void;
  /** Notifications currently shown, and a click on one (fires `notifications.onClicked`). */
  readonly notifications: {
    shown(): Array<{ id: string; title: string; message: string }>;
    click(id: string): void;
  };
  /** The person collapses or expands a group in the tab strip (fires `tabGroups.onUpdated`). */
  collapseGroup(groupId: number, collapsed: boolean): void;
  /** Deliver an alarm now (the real clock can't be fast-forwarded). */
  fireAlarm(name: string): void;
  /** Set a tab's `lastAccessed` (ms), as Chrome would have recorded it. */
  setLastAccessed(tabId: number, ms: number | undefined): void;
  /** Make a tab audible or silent (fires `tabs.onUpdated` with `audible`). */
  setAudible(tabId: number, audible: boolean): void;
  /** Move a tab to a window that is flagged incognito (only the flag; the fake has no profiles). */
  setIncognito(tabId: number, incognito: boolean): void;
  /** Stand in for the page: what `executeScript` resolves. Default: one empty result. */
  setInjectionHandler(
    handler: (injection: {
      target: { tabId: number; documentIds?: string[] };
      func: (...args: never[]) => unknown;
      args?: readonly unknown[];
    }) => Promise<Array<{ result?: unknown; documentId?: string }>>
  ): void;
  /** Extensions `management` reports (the permission still has to be granted). */
  setExtensions(list: Array<Partial<ExtensionInfo> & { id: string }>): void;
  /** The person turns an extension on or off, or removes it, in chrome://extensions. */
  userSetExtension(id: string, state: 'on' | 'off' | 'removed'): void;
  extensionEnabled(id: string): boolean | undefined;
  /** The stylesheets each tab currently has from `insertCSS`. */
  insertedCss(tabId: number): string[];
  /** Fixed injection calls. Arguments are available to assertions but deliberately absent from logs. */
  readonly scriptingCalls: readonly {
    tabId: number;
    func: (...args: never[]) => unknown;
    args?: readonly unknown[];
  }[];
  /**
   * Whether `tabs.discard` swaps the tab for one with a NEW id (default, as real Chrome 143 does,
   * firing `tabs.onReplaced`) or discards it in place and keeps the id.
   */
  setDiscardKeepsId(keeps: boolean): void;
  /** Binds (or with '' unbinds) a keyboard command, as the person does on Chrome's shortcuts page. */
  setShortcut(name: string, shortcut: string): void;
  /** Fires `bookmarks.onImportBegan` / `onImportEnded`, as Chrome does around a bookmark import. */
  beginBookmarkImport(): void;
  /** When a bookmark was made and last opened, which the real API only reports. */
  setBookmarkDates(id: string, dates: { dateAdded?: number; dateLastUsed?: number }): void;
  endBookmarkImport(): void;
  /** The omnibox as the user drives it: type after the keyword, press Enter, abandon the input. */
  readonly omnibox: {
    /** Fires `onInputStarted` (once per session) and `onInputChanged`; resolves to every `suggest` call's rows. */
    type(text: string): Promise<OmniboxSuggestResult[][]>;
    enter(text: string, disposition?: OmniboxDisposition): void;
    cancel(): void;
    /** The default-suggestion text last set (`setDefaultSuggestion`). */
    readonly defaultSuggestion: string | undefined;
  };
  /**
   * Installs a fake other-extension that answers `runtime.sendMessageToExtension(id, ...)`. A
   * handler that returns `undefined` answers nothing; one that throws makes the send reject. With
   * `hang`, the send never settles (an extension whose worker never replies).
   */
  installExtension(
    extensionId: string,
    handler: ((message: unknown) => unknown) | { hang: true }
  ): void;
  /** What `system.memory.getInfo` reports (bytes). Default: 16 GiB capacity, half available. */
  setMemory(info: { capacity: number; availableCapacity: number }): void;
  /** Convenience: `fraction` of the capacity is available. */
  setMemoryFree(fraction: number): void;
  /**
   * Advances the cumulative CPU counters of every processor, as time passing would: `busyMs` of
   * user+kernel and `idleMs` of idle each. `system.cpu.getInfo` reports them.
   */
  advanceCpu(busyMs: number, idleMs: number): void;
  /** Sets the processors outright (a counter reset after a resume, a different core count). */
  setCpu(processors: Array<{ user: number; kernel: number; idle: number }>): void;
  /** Mute a tab as the person would (fires `tabs.onUpdated` with `muted`). */
  setMuted(tabId: number, muted: boolean): void;
  /** The screens `system.display.getInfo` reports. Default: one 1440x900 screen with a menu bar. */
  setDisplays(displays: DisplayInfo[]): void;
  /** Put tabs in one split view (Chrome 140+): sets `splitViewId`, which is otherwise ABSENT. */
  setSplitView(tabIds: number[]): number;
  /** Whether the fake browser has split view at all (adds `splitViewId: -1` to every tab). Default off. */
  enableSplitView(enabled: boolean): void;
  /** The offscreen document, if one exists. */
  readonly offscreenDocument: { url: string; reasons: readonly string[] } | undefined;
  /** Errors thrown by listeners (swallowed, as Chrome does). */
  readonly listenerErrors: unknown[];
}

export type FakeChromeApi = ChromeApi & { fake: FakeControls };

interface FakeBookmark extends BookmarkNode {
  children?: string[];
}

class Emitter<A extends unknown[]> {
  private listeners = new Set<(...args: A) => void>();
  constructor(
    private name: string,
    private onDispatch: (name: string, args: A) => void,
    private errors: unknown[]
  ) {}
  subscribe: Subscribe<A> = (listener) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  emit(...args: A): void {
    this.onDispatch(this.name, args);
    for (const l of [...this.listeners]) {
      try {
        l(...args);
      } catch (e) {
        this.errors.push(e);
      }
    }
  }
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function createFakeChromeApi(
  options: { now?: () => number; autoLoad?: boolean; allowScripting?: boolean } = {}
): FakeChromeApi {
  const now = options.now ?? Date.now;
  // New navigations finish on their own (a macrotask later) unless a test takes control.
  const autoLoad = options.autoLoad ?? true;
  const allowScripting = options.allowScripting ?? false;
  const grantedScriptingTabs = new Set<number>();
  /** `tabs.createSplit` presence (Chrome 155+); absent unless a test asks for it. */
  let createSplitMode: 'absent' | 'ok' | 'throws' = 'absent';
  const log: LogEntry[] = [];
  const scriptingCalls: Array<{
    tabId: number;
    func: (...args: never[]) => unknown;
    args?: readonly unknown[];
  }> = [];
  const listenerErrors: unknown[] = [];
  const failures = new Map<string, Array<{ error: Error; skip: number }>>();
  const hooks = new Map<string, Array<{ fn: () => void | Promise<void>; skip: number }>>();
  let seq = 0;
  const askingTabs = new Set<number>();
  const badge = { text: '', title: '' };
  const tabBadges = new Map<number, { text: string; url?: string }>();
  const openDialogs = new Map<number, () => void>();

  const emitter = <A extends unknown[]>(name: string) =>
    new Emitter<A>(
      name,
      (n, args) => {
        log.push({ seq: ++seq, op: `event:${n}`, outcome: 'ok', detail: args });
      },
      listenerErrors
    );

  /**
   * Wraps a method: injected-failure check, then the body, with logging. Always async. The call is
   * logged when it starts (so the events it fires follow it in the log); a failure flips its outcome.
   */
  function op<A extends unknown[], R>(
    name: FakeMethod,
    body: (...args: A) => R,
    detail?: (...args: A) => unknown
  ): (...args: A) => Promise<R> {
    return async (...args: A) => {
      const entry: LogEntry = { seq: ++seq, op: name, outcome: 'ok', detail: detail?.(...args) };
      log.push(entry);
      const hookQueue = hooks.get(name);
      const hook = hookQueue?.[0];
      if (hook && hook.skip > 0) {
        hook.skip -= 1;
      } else if (hook) {
        hookQueue?.shift();
        await hook.fn();
      }
      const queue = failures.get(name);
      const next = queue?.[0];
      if (next && next.skip > 0) {
        next.skip -= 1;
      } else if (next) {
        queue?.shift();
        entry.outcome = 'failed';
        throw next.error;
      }
      try {
        return body(...args);
      } catch (e) {
        entry.outcome = 'failed';
        throw e;
      }
    };
  }

  // ---- windows and tabs ------------------------------------------------------------------

  let nextTabId = 1;
  let nextWindowId = 1;
  let nextGroupId = 1;
  const windows = new Map<number, BrowserWindow>();
  const tabs = new Map<number, Tab>();
  const groups = new Map<number, TabGroup>();
  let focusedWindowId: number | null = null;
  let discardKeepsId = false;
  const otherExtensions = new Map<string, ((message: unknown) => unknown) | { hang: true }>();

  const tabCreated = emitter<[Tab]>('tabs.onCreated');
  const tabUpdated = emitter<[number, TabChangeInfo, Tab]>('tabs.onUpdated');
  const tabRemoved =
    emitter<[number, { windowId: number; isWindowClosing: boolean }]>('tabs.onRemoved');
  const tabActivated = emitter<[{ tabId: number; windowId: number }]>('tabs.onActivated');
  const tabReplaced = emitter<[number, number]>('tabs.onReplaced');
  const tabMoved = emitter<[number]>('tabs.onMoved');
  const focusChanged = emitter<[number]>('windows.onFocusChanged');
  const groupUpdated = emitter<[TabGroup]>('tabGroups.onUpdated');

  const windowTabs = (windowId: number): Tab[] =>
    [...tabs.values()].filter((t) => t.windowId === windowId).sort((a, b) => a.index - b.index);
  const reindex = (windowId: number) => {
    windowTabs(windowId).forEach((t, i) => {
      t.index = i;
    });
  };
  // Split view (Chrome 140+) is off unless a test enables it: then every tab reports a `splitViewId`.
  let splitViewEnabled = false;
  let nextSplitViewId = 1;
  const splitViewIds = new Map<number, number>();
  let displays: DisplayInfo[] = [
    {
      id: '1',
      isPrimary: true,
      bounds: { left: 0, top: 0, width: 1440, height: 900 },
      workArea: { left: 0, top: 25, width: 1440, height: 875 },
    },
  ];
  /** As in Chrome: closing a pane, or taking it to another window, ends the split. */
  const dissolveSplit = (tabId: number) => {
    const id = splitViewIds.get(tabId);
    if (id === undefined) return;
    for (const [t, s] of [...splitViewIds]) if (s === id) splitViewIds.delete(t);
  };
  const snapshot = (t: Tab): Tab => ({
    ...t,
    ...(splitViewEnabled ? { splitViewId: splitViewIds.get(t.id) ?? SPLIT_VIEW_ID_NONE } : {}),
  });
  // `system.*` and `offscreen`.
  let memory = { capacity: 16 * 1024 ** 3, availableCapacity: 8 * 1024 ** 3 };
  let cpu: Array<{ user: number; kernel: number; idle: number }> = Array.from(
    { length: 4 },
    () => ({
      user: 0,
      kernel: 0,
      idle: 0,
    })
  );
  let offscreenDoc: { url: string; reasons: readonly string[] } | undefined;
  const pendingTitles = new Map<number, string>();

  /** Commit a tab's pending navigation. */
  function finishLoad(tab: Tab) {
    if (tab.status !== 'loading') return;
    const url = tab.pendingUrl ?? tab.url ?? '';
    tab.url = url;
    tab.title = pendingTitles.get(tab.id) ?? url;
    pendingTitles.delete(tab.id);
    tab.pendingUrl = undefined;
    tab.status = 'complete';
    tabUpdated.emit(tab.id, { url, title: tab.title, status: 'complete' }, snapshot(tab));
  }
  function scheduleLoad(tab: Tab) {
    if (!autoLoad) return;
    setTimeout(() => {
      const live = tabs.get(tab.id);
      if (live) finishLoad(live);
    }, 0);
  }

  function mustTab(id: number): Tab {
    const t = tabs.get(id);
    if (!t) throw new Error(`No tab with id: ${id}.`);
    return t;
  }
  function mustWindow(id: number): BrowserWindow {
    const w = windows.get(id);
    if (!w) throw new Error(`No window with id: ${id}.`);
    return w;
  }
  function mustGroup(id: number): TabGroup {
    const g = groups.get(id);
    if (!g) throw new Error(`No group with id: ${id}.`);
    return g;
  }
  function pruneEmptyGroups() {
    for (const id of [...groups.keys()]) {
      if (![...tabs.values()].some((t) => t.groupId === id)) {
        groups.delete(id);
      }
    }
  }
  function moveTabToWindow(tab: Tab, targetWindowId: number) {
    if (tab.windowId === targetWindowId) return;
    const from = tab.windowId;
    const wasActive = tab.active;
    dissolveSplit(tab.id);
    tab.windowId = targetWindowId;
    tab.active = false;
    const remaining = windowTabs(from);
    if (remaining.length === 0) {
      dropWindow(from);
    } else {
      reindex(from);
      if (wasActive && !remaining[0]?.active) activate(remaining[0] as Tab);
    }
    const others = windowTabs(targetWindowId).filter((t) => t.id !== tab.id);
    others.push(tab);
    others.forEach((t, i) => {
      t.index = i;
    });
    if (others.length === 1) activate(tab);
  }
  function resolveOrCreateGroup(
    options: {
      groupId?: number;
      createProperties?: { windowId?: number };
      title?: string;
      color?: TagColor;
      collapsed?: boolean;
      shared?: boolean;
    },
    defaultWindowId: number
  ): TabGroup {
    if (options.groupId !== undefined) return mustGroup(options.groupId);
    const windowId = options.createProperties?.windowId ?? defaultWindowId;
    mustWindow(windowId);
    const id = nextGroupId++;
    const group: TabGroup = {
      id,
      windowId,
      title: options.title ?? '',
      color: options.color ?? 'grey',
      collapsed: options.collapsed ?? false,
      shared: options.shared ?? false,
    };
    groups.set(id, group);
    return group;
  }
  function setTabPinned(tab: Tab, pinned: boolean) {
    tab.pinned = pinned;
    if (pinned && tab.groupId !== undefined && tab.groupId !== TAB_GROUP_ID_NONE) {
      tab.groupId = TAB_GROUP_ID_NONE;
      pruneEmptyGroups();
    }
    const others = windowTabs(tab.windowId).filter((t) => t.id !== tab.id);
    const pinnedOthers = others.filter((t) => t.pinned).length;
    others.splice(pinnedOthers, 0, tab);
    others.forEach((t, i) => {
      t.index = i;
    });
  }
  /**
   * Chrome (pinned by the contract suite): a tab moved to sit between two tabs of one group joins
   * that group; a grouped tab moved away from every other member leaves its group. An ungrouped
   * tab at a group's edge stays ungrouped.
   */
  function settleGroupAfterMove(tab: Tab, ordered: Tab[]) {
    const none = TAB_GROUP_ID_NONE;
    const prev = ordered[tab.index - 1]?.groupId ?? none;
    const next = ordered[tab.index + 1]?.groupId ?? none;
    const own = tab.groupId ?? none;
    if (tab.pinned) return;
    if (own === none) {
      if (prev !== none && prev === next) tab.groupId = prev;
    } else if (prev !== own && next !== own) {
      tab.groupId = prev !== none && prev === next ? prev : none;
      pruneEmptyGroups();
    }
  }
  function unpinTab(tab: Tab) {
    if (!tab.pinned) return;
    setTabPinned(tab, false);
    tabUpdated.emit(tab.id, { pinned: false }, snapshot(tab));
  }
  function groupTabsInternal(
    tabIds: number | number[],
    options: {
      groupId?: number;
      createProperties?: { windowId?: number };
      title?: string;
      color?: TagColor;
      collapsed?: boolean;
      shared?: boolean;
    } = {}
  ): TabGroup {
    const ids = [tabIds].flat();
    if (ids.length === 0) throw new Error('No tabs specified.');
    if (options.groupId !== undefined && options.createProperties !== undefined) {
      throw new Error('Cannot specify both groupId and createProperties.');
    }
    const resolved = ids.map(mustTab);
    // Chrome puts a new group in the focused window when `createProperties.windowId` is omitted
    // (moving the tabs there), not in the window of the first tab.
    // Real Chrome, called from the extension's service worker with no `createProperties`, creates
    // the group in the LAST-FOCUSED window and moves the tab there (called from an extension page
    // it uses that page's window). The fake models the worker, which is where domain code runs.
    // Code that must keep a group in a known window passes `createProperties.windowId`.
    const group = resolveOrCreateGroup(options, focusedWindowId ?? (resolved[0] as Tab).windowId);
    const wasExisting = options.groupId !== undefined;
    for (const tab of resolved) {
      moveTabToWindow(tab, group.windowId);
      unpinTab(tab);
    }
    // Chrome keeps a group's tabs in one run. An existing group takes a tab at its nearest edge
    // (a tab left of it joins at its start, a tab right of it at its end); a new group is
    // anchored where its leftmost tab was, and pulls the others in beside it in their order.
    const ordered = windowTabs(group.windowId);
    const members = ordered.filter((t) => t.groupId === group.id);
    const joining = [...new Set(resolved)].sort((a, b) => a.index - b.index);
    const rest = ordered.filter((t) => !joining.includes(t));
    let at: number;
    if (wasExisting && members.length > 0) {
      const first = rest.findIndex((t) => t.groupId === group.id);
      const last = rest.map((t) => t.groupId).lastIndexOf(group.id);
      const left = joining.filter((t) => t.index < (members[0] as Tab).index);
      const right = joining.filter((t) => !left.includes(t));
      rest.splice(last + 1, 0, ...right);
      rest.splice(first, 0, ...left);
      for (const t of joining) t.groupId = group.id;
      rest.forEach((t, i) => {
        t.index = i;
      });
      pruneEmptyGroups();
      return group;
    }
    at = Math.min(...joining.map((t) => t.index));
    at = Math.min(at, rest.length);
    rest.splice(at, 0, ...joining);
    for (const t of joining) t.groupId = group.id;
    rest.forEach((t, i) => {
      t.index = i;
    });
    pruneEmptyGroups();
    return group;
  }
  /** Chrome reports a changed `groupId` through `tabs.onUpdated`. */
  function emitGroupChanges<T>(change: () => T): T {
    const before = new Map([...tabs.values()].map((t) => [t.id, t.groupId]));
    const out = change();
    for (const t of tabs.values()) {
      if (before.has(t.id) && before.get(t.id) !== t.groupId) {
        tabUpdated.emit(t.id, { groupId: t.groupId ?? TAB_GROUP_ID_NONE }, snapshot(t));
      }
    }
    return out;
  }
  function syncFocusFlags() {
    for (const w of windows.values()) w.focused = w.id === focusedWindowId;
  }

  function newWindow(focused: boolean): BrowserWindow {
    const w: BrowserWindow = {
      id: nextWindowId++,
      focused: false,
      incognito: false,
      type: 'normal',
      state: 'normal',
      // A plausible screen rect, so the compare fallback can tile without a display API.
      left: 0,
      top: 0,
      width: 1280,
      height: 720,
    };
    windows.set(w.id, w);
    const takesFocus = focused || focusedWindowId === null;
    if (takesFocus) focusedWindowId = w.id;
    syncFocusFlags();
    if (takesFocus) focusChanged.emit(w.id);
    return w;
  }

  function activate(tab: Tab) {
    for (const t of windowTabs(tab.windowId)) {
      if (t.id !== tab.id && t.active) {
        t.active = false;
        tabUpdated.emit(t.id, {}, snapshot(t));
      }
    }
    if (!tab.active) tab.active = true;
    // Activating a discarded tab reloads it in place (same id).
    if (tab.discarded) {
      tab.discarded = false;
      tab.status = 'complete';
    }
    tab.lastAccessed = now();
    tabActivated.emit({ tabId: tab.id, windowId: tab.windowId });
  }

  function insertTab(
    props: TabCreateProps & { title?: string; loading?: boolean; favIconUrl?: string }
  ): Tab {
    let windowId = props.windowId;
    if (windowId === undefined) windowId = focusedWindowId ?? newWindow(true).id;
    mustWindow(windowId);
    const siblings = windowTabs(windowId);
    const pinnedCount = siblings.filter((t) => t.pinned).length;
    const pinned = props.pinned ?? false;
    let index = props.index ?? siblings.length;
    // Chrome keeps pinned tabs first.
    index = pinned ? Math.min(index, pinnedCount) : Math.max(index, pinnedCount);
    for (const t of siblings) if (t.index >= index) t.index += 1;
    // A tab created with a URL is loading it: empty url/title until it commits, as in Chrome.
    // The browser's own new-tab page is ready at once.
    const navigates = props.url !== undefined;
    const tab: Tab = {
      id: nextTabId++,
      windowId,
      index,
      url: navigates ? '' : 'chrome://newtab/',
      title: navigates ? '' : 'New Tab',
      active: false,
      pinned,
      groupId: TAB_GROUP_ID_NONE,
      status: navigates ? 'loading' : 'complete',
      pendingUrl: props.url,
      favIconUrl: props.favIconUrl,
      audible: false,
      // Like Chrome: a tab opened in a private window is private.
      incognito: siblings.length > 0 && siblings.every((t) => t.incognito === true),
      discarded: false,
      autoDiscardable: true,
      ...(props.openerTabId === undefined ? {} : { openerTabId: props.openerTabId }),
      muted: false,
    };
    if (props.title !== undefined) pendingTitles.set(tab.id, props.title);
    tabs.set(tab.id, tab);
    // Real Chrome: a tab created strictly between two members of a group joins it (as in move).
    if (!pinned) settleGroupAfterMove(tab, windowTabs(windowId));
    tabCreated.emit(snapshot(tab));
    if (props.active ?? true) activate(tab);
    if (navigates) scheduleLoad(tab);
    return tab;
  }

  function deleteTab(tab: Tab, isWindowClosing: boolean) {
    dissolveSplit(tab.id);
    grantedScriptingTabs.delete(tab.id);
    tabs.delete(tab.id);
    pruneEmptyGroups();
    reindex(tab.windowId);
    if (tab.active) {
      const next = windowTabs(tab.windowId).at(
        Math.min(tab.index, windowTabs(tab.windowId).length - 1)
      );
      if (next) activate(next);
    }
    tabRemoved.emit(tab.id, { windowId: tab.windowId, isWindowClosing });
  }

  function dropWindow(windowId: number) {
    windows.delete(windowId);
    if (focusedWindowId === windowId) {
      focusedWindowId = [...windows.keys()].at(-1) ?? null;
      syncFocusFlags();
      focusChanged.emit(focusedWindowId ?? WINDOW_ID_NONE);
    }
  }

  // The browser starts with one window holding a new-tab page.
  newWindow(true);
  insertTab({});
  log.length = 0;

  const tabsApi: ChromeApi['tabs'] = {
    query: op(
      'tabs.query',
      (q: TabQuery) => {
        const patterns = q.url === undefined ? null : [q.url].flat();
        return [...tabs.values()]
          .filter((t) => q.windowId === undefined || t.windowId === q.windowId)
          .filter((t) => q.active === undefined || t.active === q.active)
          .filter((t) => q.pinned === undefined || t.pinned === q.pinned)
          .filter((t) => q.groupId === undefined || (t.groupId ?? TAB_GROUP_ID_NONE) === q.groupId)
          .filter((t) => !q.lastFocusedWindow || t.windowId === focusedWindowId)
          .filter(
            (t) => patterns === null || patterns.some((p) => matchesMatchPattern(p, t.url ?? ''))
          )
          .sort((a, b) => a.windowId - b.windowId || a.index - b.index)
          .filter((t) => q.includePrivate || t.incognito !== true)
          .map(snapshot);
      },
      (q) => q
    ),
    get: op(
      'tabs.get',
      (id: number) => snapshot(mustTab(id)),
      (id) => ({ id })
    ),
    create: op(
      'tabs.create',
      (props: TabCreateProps) => {
        const { splitWithTabId, ...rest } = props;
        if (splitWithTabId === undefined) return snapshot(insertTab(rest));
        if (createSplitMode === 'absent') throw new Error("Unexpected property: 'splitWithTabId'.");
        const partner = mustTab(splitWithTabId);
        if (createSplitMode === 'throws' || splitViewIds.has(partner.id)) {
          throw new Error('tabs.create could not split');
        }
        // The documented conditions. The wording is ours: the docs give no error messages.
        if ((rest.windowId ?? focusedWindowId) !== partner.windowId) {
          throw new Error('The tab to split with must be in the same window as the new tab.');
        }
        const adjacent = [partner.index, partner.index + 1];
        if (rest.index !== undefined && !adjacent.includes(rest.index)) {
          throw new Error('The index must be adjacent to the tab to split with.');
        }
        if (rest.pinned !== undefined && rest.pinned !== partner.pinned) {
          throw new Error('Tabs must share their pinned state.');
        }
        const tab = insertTab({
          ...rest,
          windowId: partner.windowId,
          index: rest.index ?? partner.index + 1,
          pinned: partner.pinned,
        });
        tab.groupId = partner.groupId;
        const id = nextSplitViewId++;
        splitViewEnabled = true;
        splitViewIds.set(partner.id, id);
        splitViewIds.set(tab.id, id);
        return snapshot(tab);
      },
      (p) => p
    ),
    update: op(
      'tabs.update',
      (id: number, props) => {
        const tab = mustTab(id);
        const change: TabChangeInfo = {};
        if (props.url !== undefined) {
          // Navigation: the committed url stays until the load completes.
          tab.pendingUrl = props.url;
          tab.status = 'loading';
          tab.discarded = false;
          change.status = 'loading';
          scheduleLoad(tab);
        }
        if (props.pinned !== undefined && props.pinned !== tab.pinned) {
          change.pinned = props.pinned;
          setTabPinned(tab, props.pinned);
        }
        if (props.autoDiscardable !== undefined && props.autoDiscardable !== tab.autoDiscardable) {
          tab.autoDiscardable = props.autoDiscardable;
          change.autoDiscardable = props.autoDiscardable;
        }
        if (props.muted !== undefined && props.muted !== (tab.muted ?? false)) {
          tab.muted = props.muted;
          change.muted = props.muted;
        }
        if (props.active === true && !tab.active) activate(tab);
        if (Object.keys(change).length > 0) tabUpdated.emit(tab.id, change, snapshot(tab));
        return snapshot(tab);
      },
      (id, props) => ({ id, ...props })
    ),
    reload: op(
      'tabs.reload',
      (id: number) => {
        const tab = mustTab(id);
        tab.status = 'loading';
        tab.discarded = false;
        scheduleLoad(tab);
        tabUpdated.emit(tab.id, { status: 'loading' }, snapshot(tab));
      },
      (id) => ({ id })
    ),
    remove: op(
      'tabs.remove',
      (ids: number | number[]) => {
        const list = [ids].flat();
        // Chrome removes in order and stops at the first id that doesn't exist: the tabs before
        // it are already closed when the call rejects (found against real Chrome in M0b-3).
        const waits: Promise<void>[] = [];
        for (const id of list) {
          const tab = mustTab(id);
          const close = () => {
            const closingWindow = windowTabs(tab.windowId).length === 1;
            deleteTab(tab, closingWindow);
            if (closingWindow) dropWindow(tab.windowId);
          };
          const open = openDialogs.get(id);
          if (open) {
            // As Chrome does: a second remove while the dialog is up closes the tab, unanswered.
            openDialogs.delete(id);
            open();
            continue;
          }
          if (!askingTabs.has(id)) {
            close();
            continue;
          }
          waits.push(
            new Promise<void>((resolve) => {
              openDialogs.set(id, () => {
                close();
                resolve();
              });
            })
          );
        }
        return (waits.length > 0 ? Promise.all(waits).then(() => undefined) : undefined) as void;
      },
      (ids) => ({ ids: [ids].flat() })
    ),
    // Behaviour pinned against Chrome 143 (contract suite): a background tab comes back as a NEW
    // tab (new id, same window/index/pinned/group, `discarded`, status `unloaded`) with
    // `onReplaced(newId, oldId)`; an already-discarded tab rejects "Cannot discard tab with id";
    // a missing id rejects "No tab with id". Chrome (headless at least) also discards the ACTIVE
    // tab, so domain code must never rely on Chrome refusing it.
    discard: op(
      'tabs.discard',
      (id: number) => {
        const tab = mustTab(id);
        if (tab.discarded) throw new Error(`Cannot discard tab with id: ${id}.`);
        if (discardKeepsId) {
          tab.discarded = true;
          tab.status = 'unloaded';
          tabUpdated.emit(tab.id, { status: 'unloaded' }, snapshot(tab));
          return snapshot(tab);
        }
        grantedScriptingTabs.delete(tab.id);
        const replacement: Tab = { ...tab, id: nextTabId++, discarded: true, status: 'unloaded' };
        const split = splitViewIds.get(tab.id);
        if (split !== undefined) {
          splitViewIds.delete(tab.id);
          splitViewIds.set(replacement.id, split);
        }
        tabs.delete(tab.id);
        tabs.set(replacement.id, replacement);
        const pending = pendingTitles.get(tab.id);
        if (pending !== undefined) {
          pendingTitles.delete(tab.id);
          pendingTitles.set(replacement.id, pending);
        }
        tabReplaced.emit(replacement.id, tab.id);
        return snapshot(replacement);
      },
      (id) => ({ id })
    ),
    onCreated: tabCreated.subscribe,
    onUpdated: tabUpdated.subscribe,
    onRemoved: tabRemoved.subscribe,
    onActivated: tabActivated.subscribe,
    onReplaced: tabReplaced.subscribe,
    onMoved: tabMoved.subscribe,
    // Only a tab a script was run in has anything listening.
    sendMessage: op(
      'tabs.sendMessage',
      (id: number, _message: unknown) => {
        mustTab(id);
        if (!scriptingCalls.some((c) => c.tabId === id)) {
          throw new Error('Could not establish connection. Receiving end does not exist.');
        }
        return true as unknown;
      },
      (tabId, message) => ({ tabId, message })
    ),
    move: op(
      'tabs.move',
      (id: number, props: { windowId?: number; index: number }) => {
        const tab = mustTab(id);
        const target = props.windowId ?? tab.windowId;
        mustWindow(target);
        const from = tab.windowId;
        const wasActive = tab.active;
        const fromIndex = tab.index;
        tab.windowId = target;
        if (target !== from) {
          dissolveSplit(tab.id);
          tab.active = false;
          tab.groupId = TAB_GROUP_ID_NONE;
          pruneEmptyGroups();
          reindex(from);
          // Chrome closes a window that has no tabs left.
          if (windowTabs(from).length === 0) dropWindow(from);
          if (wasActive) {
            const next = windowTabs(from).at(0);
            if (next && !next.active) activate(next);
          }
        }
        const others = windowTabs(target).filter((t) => t.id !== id);
        const pinnedOthers = others.filter((t) => t.pinned).length;
        // -1 is the end of the window, as in Chrome.
        const at = props.index < 0 ? others.length : Math.min(props.index, others.length);
        // Chrome keeps pinned tabs first, and an unpinned tab never lands among them.
        others.splice(tab.pinned ? Math.min(at, pinnedOthers) : Math.max(at, pinnedOthers), 0, tab);
        others.forEach((t, i) => {
          t.index = i;
        });
        settleGroupAfterMove(tab, others);
        if (target !== from && others.length === 1) activate(tab);
        // As in Chrome: only a move within a window is `onMoved`.
        if (target === from && tab.index !== fromIndex) tabMoved.emit(tab.id);
        return snapshot(tab);
      },
      (id, props) => ({ id, ...props })
    ),
    group: op(
      'tabs.group',
      (options) => emitGroupChanges(() => groupTabsInternal(options.tabIds, options).id),
      (options) => options
    ),
    ungroup: op(
      'tabs.ungroup',
      (tabIds) => {
        const ids = [tabIds].flat();
        if (ids.length === 0) throw new Error('No tabs specified.');
        const resolved = ids.map(mustTab);
        emitGroupChanges(() => {
          for (const tab of resolved) tab.groupId = TAB_GROUP_ID_NONE;
          pruneEmptyGroups();
        });
      },
      (tabIds) => ({ tabIds: [tabIds].flat() })
    ),
    // A getter, so `setCreateSplit` can add the API after construction: `typeof
    // api.tabs.createSplit === 'function'` is the §7.16 rule 10 feature detection.
    get createSplit(): ChromeApi['tabs']['createSplit'] {
      if (createSplitMode === 'absent') return undefined;
      return op('tabs.createSplit', (tabIds: [number, number]) => {
        if (createSplitMode === 'throws') throw new Error('tabs.createSplit refused');
        const a = mustTab(tabIds[0]);
        const b = mustTab(tabIds[1]);
        if (a.id === b.id) throw new Error('A tab cannot be split with itself.');
        if (a.windowId !== b.windowId) throw new Error('Tabs must share a window.');
        if (Math.abs(a.index - b.index) !== 1) throw new Error('Tabs must be adjacent.');
        if (a.pinned !== b.pinned) throw new Error('Tabs must share their pinned state.');
        if ((a.groupId ?? TAB_GROUP_ID_NONE) !== (b.groupId ?? TAB_GROUP_ID_NONE)) {
          throw new Error('Tabs must share their group.');
        }
        if (
          splitViewIds.has(a.id) ||
          splitViewIds.has(b.id) ||
          (a.splitViewId !== undefined && a.splitViewId !== SPLIT_VIEW_ID_NONE) ||
          (b.splitViewId !== undefined && b.splitViewId !== SPLIT_VIEW_ID_NONE)
        ) {
          throw new Error('Tabs must not already be in a split view.');
        }
        const id = nextSplitViewId++;
        splitViewEnabled = true;
        splitViewIds.set(a.id, id);
        splitViewIds.set(b.id, id);
      });
    },
    get unsplit(): ChromeApi['tabs']['unsplit'] {
      if (createSplitMode === 'absent') return undefined;
      return op('tabs.unsplit', (splitViewId: number) => {
        const panes = [...splitViewIds].filter(([, id]) => id === splitViewId);
        if (panes.length === 0) throw new Error(`No split view with id: ${splitViewId}.`);
        for (const [tabId] of panes) splitViewIds.delete(tabId);
      });
    },
  };

  const tabGroupsApi: ChromeApi['tabGroups'] = {
    get: op(
      'tabGroups.get',
      (groupId: number) => ({ ...mustGroup(groupId) }),
      (groupId) => ({ groupId })
    ),
    query: op(
      'tabGroups.query',
      (q: TabGroupQuery = {}) =>
        [...groups.values()]
          .filter((g) => q.windowId === undefined || g.windowId === q.windowId)
          .filter((g) => q.title === undefined || (g.title ?? '') === q.title)
          .filter((g) => q.color === undefined || g.color === q.color)
          .filter((g) => q.collapsed === undefined || g.collapsed === q.collapsed)
          .map((g) => ({ ...g })),
      (q) => q ?? {}
    ),
    update: op(
      'tabGroups.update',
      (groupId: number, props: TabGroupUpdateProps) => {
        const g = mustGroup(groupId);
        const before = JSON.stringify([g.title, g.color, g.collapsed]);
        if (props.title !== undefined) g.title = props.title;
        if (props.color !== undefined) g.color = props.color;
        if (props.collapsed !== undefined) g.collapsed = props.collapsed;
        if (JSON.stringify([g.title, g.color, g.collapsed]) !== before) groupUpdated.emit({ ...g });
        return { ...g };
      },
      (groupId, props) => ({ groupId, ...props })
    ),
    onUpdated: groupUpdated.subscribe,
    move: op(
      'tabGroups.move',
      (groupId: number, props: { windowId?: number; index: number }) => {
        const g = mustGroup(groupId);
        const target = props.windowId ?? g.windowId;
        mustWindow(target);
        const members = windowTabs(g.windowId).filter((t) => t.groupId === groupId);
        for (const m of members) {
          if (target !== g.windowId) {
            moveTabToWindow(m, target);
            m.groupId = groupId;
          }
        }
        g.windowId = target;
        const rest = windowTabs(target).filter((t) => t.groupId !== groupId);
        const pinned = rest.filter((t) => t.pinned).length;
        const raw = props.index < 0 ? rest.length : Math.min(props.index, rest.length);
        rest.splice(Math.max(raw, pinned), 0, ...members);
        rest.forEach((t, i) => {
          t.index = i;
        });
        return { ...g };
      },
      (groupId, props) => ({ groupId, ...props })
    ),
  };

  const windowsApi: ChromeApi['windows'] = {
    get: op(
      'windows.get',
      (id: number) => ({ ...mustWindow(id) }),
      (id) => ({ id })
    ),
    getAll: op('windows.getAll', () =>
      [...windows.values()].map((w) => ({
        ...w,
        incognito: windowTabs(w.id).some((t) => t.incognito === true),
      }))
    ),
    create: op(
      'windows.create',
      (props?: Parameters<ChromeApi['windows']['create']>[0]) => {
        const moved = props?.tabId === undefined ? undefined : mustTab(props.tabId);
        const w = newWindow(props?.focused ?? true);
        if (props?.type !== undefined) w.type = props.type;
        if (moved) {
          emitGroupChanges(() => {
            moved.groupId = TAB_GROUP_ID_NONE;
            moveTabToWindow(moved, w.id);
          });
          unpinTab(moved);
          moved.index = 0;
          activate(moved);
          pruneEmptyGroups();
        } else insertTab({ windowId: w.id, url: props?.url });
        return { ...mustWindow(w.id) };
      },
      (p) => p
    ),
    update: op(
      'windows.update',
      (
        id: number,
        props: {
          focused?: boolean;
          left?: number;
          top?: number;
          width?: number;
          height?: number;
          state?: 'normal' | 'minimized' | 'maximized' | 'fullscreen';
        }
      ) => {
        const w = mustWindow(id);
        if (props.focused) {
          const changed = focusedWindowId !== id;
          focusedWindowId = id;
          syncFocusFlags();
          if (changed) focusChanged.emit(id);
        }
        // Bounds apply in `normal` state, as in Chrome (a maximised window ignores them).
        if (props.state !== undefined) w.state = props.state;
        if (w.state === 'normal') {
          if (props.left !== undefined) w.left = props.left;
          if (props.top !== undefined) w.top = props.top;
          if (props.width !== undefined) w.width = props.width;
          if (props.height !== undefined) w.height = props.height;
        }
        return { ...mustWindow(id) };
      },
      (id, props) => ({ id, ...props })
    ),
    onFocusChanged: focusChanged.subscribe,
    remove: op(
      'windows.remove',
      (id: number) => {
        mustWindow(id);
        for (const tab of windowTabs(id)) deleteTab(tab, true);
        dropWindow(id);
      },
      (id) => ({ id })
    ),
  };

  // ---- keyboard commands: unbound, as a new install is --------------------------------------
  const shortcuts = new Map<string, string>([
    ['open-palette', ''],
    ['previous-tab', ''],
  ]);

  // ---- bookmarks -------------------------------------------------------------------------

  const bookmarks = new Map<string, FakeBookmark>();
  let nextBookmarkId = 3;
  const bookmarkRemoved =
    emitter<[string, { parentId: string; index: number }]>('bookmarks.onRemoved');
  const bookmarkChanged = emitter<[string, { title: string; url?: string }]>('bookmarks.onChanged');
  const bookmarkCreated = emitter<[string, BookmarkNode]>('bookmarks.onCreated');
  const bookmarkMoved =
    emitter<[string, { parentId: string; index: number; oldParentId: string; oldIndex: number }]>(
      'bookmarks.onMoved'
    );
  const importBegan = emitter<[]>('bookmarks.onImportBegan');
  const importEnded = emitter<[]>('bookmarks.onImportEnded');

  bookmarks.set(BOOKMARKS_ROOT_ID, { id: BOOKMARKS_ROOT_ID, title: '', children: ['1', '2'] });
  bookmarks.set('1', {
    id: '1',
    parentId: BOOKMARKS_ROOT_ID,
    index: 0,
    title: 'Bookmarks bar',
    folderType: 'bookmarks-bar',
    children: [],
  });
  bookmarks.set(OTHER_BOOKMARKS_FALLBACK_ID, {
    id: OTHER_BOOKMARKS_FALLBACK_ID,
    parentId: BOOKMARKS_ROOT_ID,
    index: 1,
    title: 'Other bookmarks',
    folderType: 'other',
    children: [],
  });

  const publicNode = (n: FakeBookmark): BookmarkNode => {
    const { children: _children, ...rest } = n;
    return { ...rest };
  };
  function mustBookmark(id: string): FakeBookmark {
    const n = bookmarks.get(id);
    if (!n) throw new Error(`Can't find bookmark for id.`);
    return n;
  }
  const isRootFolder = (id: string) =>
    id === BOOKMARKS_ROOT_ID || bookmarks.get(id)?.parentId === BOOKMARKS_ROOT_ID;
  function reindexChildren(parent: FakeBookmark) {
    parent.children?.forEach((cid, i) => {
      const c = bookmarks.get(cid);
      if (c) c.index = i;
    });
  }
  function detach(node: FakeBookmark) {
    const parent = mustBookmark(node.parentId ?? BOOKMARKS_ROOT_ID);
    const index = node.index ?? 0;
    parent.children = (parent.children ?? []).filter((c) => c !== node.id);
    reindexChildren(parent);
    return { parentId: parent.id, index };
  }
  function dropSubtree(node: FakeBookmark) {
    for (const cid of node.children ?? []) {
      const child = bookmarks.get(cid);
      if (child) dropSubtree(child);
    }
    bookmarks.delete(node.id);
  }

  const bookmarksApi: ChromeApi['bookmarks'] = {
    get: op(
      'bookmarks.get',
      (id: string) => publicNode(mustBookmark(id)),
      (id) => ({ id })
    ),
    getChildren: op(
      'bookmarks.getChildren',
      (id: string) => (mustBookmark(id).children ?? []).map((cid) => publicNode(mustBookmark(cid))),
      (id) => ({ id })
    ),
    create: op(
      'bookmarks.create',
      (props) => {
        const parentId = props.parentId ?? OTHER_BOOKMARKS_FALLBACK_ID;
        const parent = bookmarks.get(parentId);
        if (!parent) throw new Error(`Can't find parent bookmark for id.`);
        if (!parent.children) throw new Error('Parent node is not a folder.');
        if (parentId === BOOKMARKS_ROOT_ID)
          throw new Error("Can't modify the root bookmark folders.");
        if (props.url !== undefined) {
          // Real Chrome rejects what doesn't parse as an absolute URL (relative paths), and
          // accepts every scheme that does, including javascript: (bookmarklets) and data:.
          try {
            new URL(props.url);
          } catch {
            throw new Error('Invalid URL.');
          }
        }
        const index = Math.min(props.index ?? parent.children.length, parent.children.length);
        const node: FakeBookmark = {
          id: String(nextBookmarkId++),
          parentId,
          index,
          title: props.title ?? '',
          ...(props.url !== undefined ? { url: props.url } : { children: [] }),
        };
        bookmarks.set(node.id, node);
        parent.children.splice(index, 0, node.id);
        reindexChildren(parent);
        bookmarkCreated.emit(node.id, publicNode(node));
        return publicNode(node);
      },
      (p) => p
    ),
    update: op(
      'bookmarks.update',
      (id: string, changes) => {
        const node = mustBookmark(id);
        if (isRootFolder(id)) throw new Error("Can't modify the root bookmark folders.");
        if (changes.title !== undefined) node.title = changes.title;
        if (changes.url !== undefined && node.url !== undefined) node.url = changes.url;
        bookmarkChanged.emit(id, {
          title: node.title,
          ...(node.url !== undefined ? { url: node.url } : {}),
        });
        return publicNode(node);
      },
      (id, c) => ({ id, ...c })
    ) as ChromeApi['bookmarks']['update'],
    move: op(
      'bookmarks.move',
      (id: string, destination: { parentId: string; index?: number }) => {
        const node = mustBookmark(id);
        if (isRootFolder(id)) throw new Error("Can't modify the root bookmark folders.");
        const parent = bookmarks.get(destination.parentId);
        if (!parent?.children) throw new Error(`Can't find parent bookmark for id.`);
        let cursor: FakeBookmark | undefined = parent;
        while (cursor) {
          if (cursor.id === id) throw new Error("Can't move a folder into itself.");
          cursor = cursor.parentId ? bookmarks.get(cursor.parentId) : undefined;
        }
        const old = detach(node);
        const index = Math.min(destination.index ?? parent.children.length, parent.children.length);
        parent.children.splice(index, 0, id);
        node.parentId = parent.id;
        reindexChildren(parent);
        bookmarkMoved.emit(id, {
          parentId: parent.id,
          index,
          oldParentId: old.parentId,
          oldIndex: old.index,
        });
        return publicNode(node);
      },
      (id, d) => ({ id, ...d })
    ),
    remove: op(
      'bookmarks.remove',
      (id: string) => {
        const node = mustBookmark(id);
        if (isRootFolder(id)) throw new Error("Can't modify the root bookmark folders.");
        if (node.children && node.children.length > 0) {
          throw new Error("Can't remove non-empty folder (use recursive removal).");
        }
        const where = detach(node);
        bookmarks.delete(id);
        bookmarkRemoved.emit(id, where);
      },
      (id) => ({ id })
    ),
    removeTree: op(
      'bookmarks.removeTree',
      (id: string) => {
        const node = mustBookmark(id);
        if (isRootFolder(id)) throw new Error("Can't modify the root bookmark folders.");
        const where = detach(node);
        dropSubtree(node);
        // One event for the removed folder, as Chrome fires; children get none of their own.
        bookmarkRemoved.emit(id, where);
      },
      (id) => ({ id })
    ),
    search: op(
      'bookmarks.search',
      (q) => {
        const all = [...bookmarks.values()].filter((n) => !isRootFolder(n.id));
        if (typeof q === 'string') {
          const words = q.toLowerCase().split(/\s+/).filter(Boolean);
          return all
            .filter((n) => {
              const hay = `${n.title} ${n.url ?? ''}`.toLowerCase();
              return words.every((w) => hay.includes(w));
            })
            .map(publicNode);
        }
        return all
          .filter((n) => q.url === undefined || n.url === q.url)
          .filter((n) => q.title === undefined || n.title === q.title)
          .map(publicNode);
      },
      (q) => ({ q })
    ),
    onRemoved: bookmarkRemoved.subscribe,
    onChanged: bookmarkChanged.subscribe,
    onCreated: bookmarkCreated.subscribe,
    onMoved: bookmarkMoved.subscribe,
    onImportBegan: importBegan.subscribe,
    onImportEnded: importEnded.subscribe,
  };

  // ---- storage ---------------------------------------------------------------------------

  const utf8 = new TextEncoder();
  // Chrome counts the UTF-8 bytes of the key plus the JSON-encoded value.
  const itemBytes = (key: string, value: unknown) =>
    utf8.encode(key).length + utf8.encode(JSON.stringify(value)).length;

  const storageChanged =
    emitter<[Record<string, StorageChange>, StorageAreaName]>('storage.onChanged');

  function makeArea(name: StorageAreaName): StorageArea {
    const data = new Map<string, unknown>();
    return {
      get: op(
        `storage.${name}.get`,
        (keys?: string | string[]) => {
          const wanted = keys === undefined ? [...data.keys()] : [keys].flat();
          const out: Record<string, unknown> = {};
          for (const k of wanted) if (data.has(k)) out[k] = clone(data.get(k));
          return out;
        },
        (keys) => ({ keys })
      ),
      set: op(
        `storage.${name}.set`,
        (items: Record<string, unknown>) => {
          const next = new Map(data);
          for (const [k, v] of Object.entries(items)) {
            if (v !== undefined) next.set(k, clone(v));
          }
          if (name === 'sync') {
            let total = 0;
            for (const [k, v] of next) {
              const bytes = itemBytes(k, v);
              if (bytes > SYNC_QUOTA_BYTES_PER_ITEM) {
                throw new Error('Resource::kQuotaBytesPerItem quota exceeded');
              }
              total += bytes;
            }
            if (next.size > SYNC_MAX_ITEMS) throw new Error('MAX_ITEMS quota exceeded');
            if (total > SYNC_QUOTA_BYTES) throw new Error('Resource::kQuotaBytes quota exceeded');
          }
          // Atomic: only commit once every check passed.
          const changes: Record<string, StorageChange> = {};
          for (const [k, v] of next) {
            if (JSON.stringify(data.get(k)) !== JSON.stringify(v)) {
              changes[k] = {
                ...(data.has(k) ? { oldValue: clone(data.get(k)) } : {}),
                newValue: clone(v),
              };
            }
          }
          data.clear();
          for (const [k, v] of next) data.set(k, v);
          if (Object.keys(changes).length > 0) storageChanged.emit(changes, name);
        },
        (items) => ({ keys: Object.keys(items) })
      ),
      remove: op(
        `storage.${name}.remove`,
        (keys: string | string[]) => {
          const changes: Record<string, StorageChange> = {};
          for (const k of [keys].flat()) {
            if (data.has(k)) changes[k] = { oldValue: clone(data.get(k)) };
            data.delete(k);
          }
          if (Object.keys(changes).length > 0) storageChanged.emit(changes, name);
        },
        (keys) => ({ keys })
      ),
    };
  }

  // ---- omnibox ---------------------------------------------------------------------------

  const omniStarted = emitter<[]>('omnibox.onInputStarted');
  const omniChanged =
    emitter<[string, (r: OmniboxSuggestResult[]) => void]>('omnibox.onInputChanged');
  const omniEntered = emitter<[string, OmniboxDisposition]>('omnibox.onInputEntered');
  const omniCancelled = emitter<[]>('omnibox.onInputCancelled');
  let omniSession = false;
  let omniDefault: string | undefined;
  let omniSeq = 0;

  const omniboxApi: ChromeApi['omnibox'] = {
    setDefaultSuggestion: (suggestion) => {
      omniDefault = suggestion.description;
    },
    onInputStarted: omniStarted.subscribe,
    onInputChanged: omniChanged.subscribe,
    onInputEntered: omniEntered.subscribe,
    onInputCancelled: omniCancelled.subscribe,
  };

  const omniboxControls: FakeControls['omnibox'] = {
    async type(text) {
      if (!omniSession) {
        omniSession = true;
        omniStarted.emit();
      }
      // Chrome ignores `suggest` calls for an input that has since changed; so does the fake.
      const mine = ++omniSeq;
      const calls: OmniboxSuggestResult[][] = [];
      let wake: () => void = () => undefined;
      const first = new Promise<void>((resolve) => {
        wake = resolve;
      });
      omniChanged.emit(text, (rows) => {
        if (mine !== omniSeq) return;
        calls.push(rows.map((r) => ({ ...r })));
        wake();
      });
      await Promise.race([first, new Promise((r) => setTimeout(r, 1000))]);
      await new Promise((r) => setTimeout(r, 0));
      return calls;
    },
    enter(text, disposition = 'currentTab') {
      omniSession = false;
      omniEntered.emit(text, disposition);
    },
    cancel() {
      omniSession = false;
      omniCancelled.emit();
    },
    get defaultSuggestion() {
      return omniDefault;
    },
  };

  let injectionHandler: Parameters<FakeControls['setInjectionHandler']>[0] | undefined;

  // ---- permissions and notifications -----------------------------------------------------

  // What the manifest grants at install time. `notifications` and `cookies` are optional:
  // absent until requested; the localhost/127.0.0.1 hosts are OPTIONAL host permissions (M3).
  const granted = new Set<string>([
    'tabs',
    'bookmarks',
    'storage',
    'activeTab',
    'scripting',
    'tabGroups',
    'alarms',
    'system.memory',
    'system.cpu',
    'offscreen',
  ]);
  const grantedOrigins = new Set<string>();
  let otherDevices: Device[] = [];
  const sessionsApi: ChromeApi['sessions'] = {
    getDevices: async () => {
      if (!granted.has('sessions')) throw new Error('The sessions permission is not granted');
      return structuredClone(otherDevices);
    },
  };
  let permissionAnswer = true;
  const permissionRemoved = emitter<[]>('permissions.onRemoved');
  const shown = new Map<string, { title: string; message: string }>();
  const notificationClicked = emitter<[string]>('notifications.onClicked');

  const isOriginPattern = (name: string) => name === '<all_urls>' || name.includes('://');

  /**
   * Whether a granted host pattern covers a REQUESTED pattern (Chrome's `contains` subsumption):
   * the request becomes a probe URL and the granted pattern is matched against it, so a granted
   * `http://localhost/*` covers `http://localhost:8080/*` (match patterns ignore the port).
   */
  function originCovers(grantedPattern: string, requested: string): boolean {
    if (requested === '<all_urls>') return grantedPattern === '<all_urls>';
    if (grantedPattern === '<all_urls>') return isValidMatchPattern(requested);
    const probe = requested.replace(/\*+$/, '__probe');
    try {
      return matchesMatchPattern(grantedPattern, probe);
    } catch {
      return grantedPattern === requested;
    }
  }

  /** Whether a granted host pattern covers a concrete page URL (scripting host access). */
  function originCoversUrl(grantedPattern: string, url: string): boolean {
    try {
      return matchesMatchPattern(grantedPattern, url);
    } catch {
      return false;
    }
  }

  const permissionsApi: ChromeApi['permissions'] = {
    contains: async (request) => {
      if (!(request.permissions ?? []).every((p) => granted.has(p))) return false;
      return (request.origins ?? []).every((o) =>
        [...grantedOrigins].some((g) => originCovers(g, o))
      );
    },
    request: async (request) => {
      if (!permissionAnswer) return false;
      for (const p of request.permissions ?? []) granted.add(p);
      for (const o of request.origins ?? []) grantedOrigins.add(o);
      return true;
    },
    remove: async (request) => {
      let removed = false;
      for (const p of request.permissions ?? []) removed = granted.delete(p) || removed;
      // As in Chrome: every granted host the requested pattern contains goes, held or not.
      for (const o of request.origins ?? []) {
        for (const g of [...grantedOrigins]) {
          if (g === o || originCovers(o, g)) removed = grantedOrigins.delete(g) || removed;
        }
      }
      if (removed) permissionRemoved.emit();
      return removed;
    },
    onRemoved: permissionRemoved.subscribe,
  };
  const notificationsApi: ChromeApi['notifications'] = {
    create: async (id, options) => {
      if (!granted.has('notifications')) {
        throw new Error('The notifications permission is not granted');
      }
      shown.set(id, { title: options.title, message: options.message });
      return id;
    },
    clear: async (id) => shown.delete(id),
    onClicked: notificationClicked.subscribe,
  };

  // ---- cookies (optional `cookies` permission, M3 profiles) --------------------------------

  const cookieStore = new Map<string, Cookie & { url: string }>();
  const cookiesApi: ChromeApi['cookies'] = {
    getAll: async (props: { url: string } | { domain: string }) => {
      if (!granted.has('cookies')) throw new Error('The cookies permission is not granted');
      const at = 'url' in props ? new URL(props.url) : undefined;
      const host = 'domain' in props ? props.domain : (at as URL).hostname;
      // Cookies ignore ports. Longer paths first, as Chrome sorts them.
      return [...cookieStore.values()]
        .filter((c) => {
          const own = (c.domain as string).replace(/^\./, '');
          if (!at) return own === host || own.endsWith(`.${host}`);
          const sent = own === host || (!c.hostOnly && host.endsWith(`.${own}`));
          return sent && at.pathname.startsWith(c.path);
        })
        .sort((a, b) => b.path.length - a.path.length)
        .map(({ url: _, ...c }) => c);
    },
    set: async (props) => {
      if (!granted.has('cookies')) throw new Error('The cookies permission is not granted');
      const domain = props.domain
        ? `.${props.domain.replace(/^\./, '')}`
        : new URL(props.url).hostname;
      const path = props.path ?? '/';
      const key = `${domain}|${path}|${props.name}`;
      if (props.expirationDate !== undefined && props.expirationDate < 1_000) {
        // Chrome deletes the one there and answers with nothing.
        cookieStore.delete(key);
        throw new Error('cookies.set did not store the cookie');
      }
      cookieStore.set(key, {
        url: props.url,
        name: props.name,
        value: props.value,
        path,
        secure: props.secure ?? false,
        httpOnly: props.httpOnly ?? false,
        sameSite: props.sameSite ?? 'unspecified',
        domain,
        hostOnly: props.domain === undefined,
        ...(props.expirationDate === undefined ? {} : { expirationDate: props.expirationDate }),
      });
    },
    remove: async (props) => {
      if (!granted.has('cookies')) throw new Error('The cookies permission is not granted');
      // As Chrome: every cookie of that name a page at `url` is sent.
      const sent = await cookiesApi.getAll({ url: props.url });
      const gone = sent.filter((c) => c.name === props.name);
      for (const c of gone) cookieStore.delete(`${c.domain}|${c.path}|${c.name}`);
      return { removed: gone.length > 0 };
    },
  };

  // ---- alarms ----------------------------------------------------------------------------

  const alarms = new Map<string, Alarm>();
  const alarmFired = emitter<[Alarm]>('alarms.onAlarm');

  const alarmsApi: ChromeApi['alarms'] = {
    get: op(
      'alarms.get',
      (name: string) => {
        const a = alarms.get(name);
        return a ? { ...a } : undefined;
      },
      (name) => ({ name })
    ),
    create: op(
      'alarms.create',
      (name: string, info: AlarmInfo) => {
        const scheduledTime =
          info.when ?? now() + (info.delayInMinutes ?? info.periodInMinutes ?? 0) * 60_000;
        alarms.set(name, { name, scheduledTime, periodInMinutes: info.periodInMinutes });
      },
      (name, info) => ({ name, ...info })
    ),
    clear: op(
      'alarms.clear',
      (name: string) => alarms.delete(name),
      (name) => ({ name })
    ),
    onAlarm: alarmFired.subscribe,
  };

  const systemApi: ChromeApi['system'] = {
    display: { getInfo: op('system.display.getInfo', () => structuredClone(displays)) },
    memory: {
      getInfo: op('system.memory.getInfo', () => ({ ...memory })),
    },
    cpu: {
      getInfo: op('system.cpu.getInfo', () => ({
        processors: cpu.map((p) => ({
          usage: { ...p, total: p.user + p.kernel + p.idle },
        })),
      })),
    },
  };
  // Chrome allows one offscreen document per extension, and says so.
  const offscreenApi: ChromeApi['offscreen'] = {
    createDocument: op(
      'offscreen.createDocument',
      (props: { url: string; reasons: readonly string[]; justification: string }) => {
        if (offscreenDoc) throw new Error('Only a single offscreen document may be created.');
        if (props.reasons.length === 0) throw new Error('At least one reason must be specified.');
        if (props.justification.trim() === '') throw new Error('A justification is required.');
        offscreenDoc = { url: props.url, reasons: [...props.reasons] };
      },
      (props) => ({ url: props.url, reasons: props.reasons })
    ),
    closeDocument: op('offscreen.closeDocument', () => {
      if (!offscreenDoc) throw new Error('No current offscreen document.');
      offscreenDoc = undefined;
    }),
    hasDocument: op('offscreen.hasDocument', () => offscreenDoc !== undefined),
  };

  // ---- controls --------------------------------------------------------------------------

  const fake: FakeControls = {
    setInjectionHandler: (handler) => {
      injectionHandler = handler;
    },
    log,
    scriptingCalls,
    setExtensions(list) {
      extensions.clear();
      for (const e of list) {
        extensions.set(e.id, {
          name: e.id,
          enabled: true,
          type: 'extension',
          mayDisable: true,
          installType: 'normal',
          ...e,
        });
      }
    },
    userSetExtension(id, state) {
      const e = extensions.get(id);
      if (!e) return;
      if (state === 'removed') extensions.delete(id);
      else toggle(e, state === 'on');
    },
    extensionEnabled: (id) => extensions.get(id)?.enabled,
    insertedCss: (tabId) => [...(css.get(tabId) ?? [])],
    ops: () => log.filter((e) => e.outcome === 'ok').map((e) => e.op),
    clearLog: () => {
      log.length = 0;
    },
    failNext(method, error = new Error(`Injected failure: ${method}`), options) {
      const list = failures.get(method) ?? [];
      list.push({
        error: typeof error === 'string' ? new Error(error) : error,
        skip: options?.skip ?? 0,
      });
      failures.set(method, list);
    },
    beforeCall(method, fn, options) {
      const list = hooks.get(method) ?? [];
      list.push({ fn, skip: options?.skip ?? 0 });
      hooks.set(method, list);
    },
    completeLoad(tabId) {
      finishLoad(mustTab(tabId));
    },
    askBeforeClose(tabId) {
      mustTab(tabId);
      askingTabs.add(tabId);
    },
    answerClose(tabId, answer) {
      const leave = openDialogs.get(tabId);
      openDialogs.delete(tabId);
      if (answer === 'leave') leave?.();
    },
    addTab(props = {}) {
      const tab = insertTab(props);
      if (!props.loading) finishLoad(tab);
      return snapshot(tab);
    },
    addWindow(props) {
      const w = newWindow(props?.focused ?? true);
      if (props?.type !== undefined) w.type = props.type;
      if (props?.left !== undefined) w.left = props.left;
      if (props?.top !== undefined) w.top = props.top;
      if (props?.width !== undefined) w.width = props.width;
      if (props?.height !== undefined) w.height = props.height;
      insertTab({ windowId: w.id });
      return { ...mustWindow(w.id) };
    },
    setTabTitle(tabId, title) {
      const tab = mustTab(tabId);
      tab.title = title;
      tabUpdated.emit(tab.id, { title }, snapshot(tab));
    },
    setTabFavicon(tabId, favIconUrl) {
      const tab = mustTab(tabId);
      tab.favIconUrl = favIconUrl;
      tabUpdated.emit(tab.id, { favIconUrl }, snapshot(tab));
    },
    pushStateUrl(tabId, url) {
      const tab = mustTab(tabId);
      tab.url = url;
      tabUpdated.emit(tab.id, { status: 'loading', url }, snapshot(tab));
      tabUpdated.emit(tab.id, { status: 'complete' }, snapshot(tab));
    },
    grantActiveTab(tabId) {
      mustTab(tabId);
      grantedScriptingTabs.add(tabId);
    },
    revokeActiveTab(tabId) {
      grantedScriptingTabs.delete(tabId);
    },
    replaceTab(tabId) {
      const old = mustTab(tabId);
      grantedScriptingTabs.delete(old.id);
      const copy: Tab = { ...old, id: nextTabId++ };
      tabs.delete(old.id);
      tabs.set(copy.id, copy);
      tabReplaced.emit(copy.id, old.id);
      return snapshot(copy);
    },
    addGroup(tabIds, props) {
      return { ...groupTabsInternal(tabIds, props) };
    },
    setGroupShared(groupId, shared) {
      mustGroup(groupId).shared = shared;
    },
    setLastAccessed(tabId, ms) {
      mustTab(tabId).lastAccessed = ms;
    },
    setAudible(tabId, audible) {
      const tab = mustTab(tabId);
      tab.audible = audible;
      tabUpdated.emit(tab.id, { audible }, snapshot(tab));
    },
    setIncognito(tabId, incognito) {
      mustTab(tabId).incognito = incognito;
    },
    setDevices(devices) {
      otherDevices = devices;
    },
    setPermissionAnswer(grant) {
      permissionAnswer = grant;
    },
    setPermission(name, isGranted) {
      if (isOriginPattern(name)) {
        if (isGranted) grantedOrigins.add(name);
        else if (grantedOrigins.delete(name)) permissionRemoved.emit();
        return;
      }
      if (isGranted) granted.add(name);
      else if (granted.delete(name)) permissionRemoved.emit();
    },
    cookies: {
      all: () => [...cookieStore.values()].map((c) => ({ ...c })),
    },
    setCreateSplit(mode) {
      createSplitMode = mode;
    },
    notifications: {
      shown: () => [...shown].map(([id, n]) => ({ id, ...n })),
      click(id) {
        if (!shown.has(id)) throw new Error(`No notification ${id}`);
        notificationClicked.emit(id);
      },
    },
    collapseGroup(groupId, collapsed) {
      const g = mustGroup(groupId);
      g.collapsed = collapsed;
      groupUpdated.emit({ ...g });
    },
    fireAlarm(name) {
      const alarm = alarms.get(name);
      if (!alarm) throw new Error(`No alarm named ${name}`);
      if (alarm.periodInMinutes === undefined) alarms.delete(name);
      alarmFired.emit({ ...alarm });
    },
    setDiscardKeepsId(keeps) {
      discardKeepsId = keeps;
    },
    setMemory(info) {
      memory = { ...info };
    },
    setMemoryFree(fraction) {
      memory = { ...memory, availableCapacity: Math.round(memory.capacity * fraction) };
    },
    advanceCpu(busyMs, idleMs) {
      cpu = cpu.map((p) => ({
        user: p.user + busyMs * 0.7,
        kernel: p.kernel + busyMs * 0.3,
        idle: p.idle + idleMs,
      }));
    },
    setCpu(processors) {
      cpu = processors.map((p) => ({ ...p }));
    },
    setMuted(tabId, muted) {
      const tab = mustTab(tabId);
      tab.muted = muted;
      tabUpdated.emit(tab.id, { muted }, snapshot(tab));
    },
    setDisplays(next) {
      displays = next;
    },
    setSplitView(tabIds) {
      splitViewEnabled = true;
      const id = nextSplitViewId++;
      for (const t of tabIds) splitViewIds.set(mustTab(t).id, id);
      return id;
    },
    enableSplitView(enabled) {
      splitViewEnabled = enabled;
    },
    get offscreenDocument() {
      return offscreenDoc ? { ...offscreenDoc } : undefined;
    },
    setBookmarkDates(id, dates) {
      Object.assign(mustBookmark(id), dates);
    },
    beginBookmarkImport() {
      importBegan.emit();
    },
    endBookmarkImport() {
      importEnded.emit();
    },
    setShortcut: (name, shortcut) => void shortcuts.set(name, shortcut),
    omnibox: omniboxControls,
    installExtension(extensionId, handler) {
      otherExtensions.set(extensionId, handler);
    },
    listenerErrors,
  };

  // ---- other extensions, injected CSS, browsing data -------------------------------------

  const extensions = new Map<string, ExtensionInfo>();
  const extensionEnabled = emitter<[ExtensionInfo]>('management.onEnabled');
  const css = new Map<number, string[]>();
  const needs = (name: string) => {
    if (!granted.has(name)) throw new Error(`The ${name} permission is not granted`);
  };
  const extension = (id: string) => {
    needs('management');
    const e = extensions.get(id);
    if (!e) throw new Error(`Failed to find extension with id ${id}.`);
    return e;
  };
  const toggle = (e: ExtensionInfo, enabled: boolean) => {
    if (e.enabled === enabled) return;
    e.enabled = enabled;
    if (enabled) extensionEnabled.emit({ ...e });
  };
  const hostFor = (tabId: number) => {
    const tab = mustTab(tabId);
    const url = tab.url || tab.pendingUrl || '';
    if (![...grantedOrigins].some((g) => originCoversUrl(g, url))) {
      throw new Error('Missing host permission for the tab');
    }
  };
  const managementApi: ChromeApi['management'] = {
    getSelf: async () => ({
      id: 'tagged.test',
      name: 'Tagged',
      enabled: true,
      type: 'extension',
      mayDisable: true,
      installType: 'normal',
    }),
    getAll: op('management.getAll', () => {
      needs('management');
      return [...extensions.values()].map((e) => ({ ...e }));
    }),
    get: op(
      'management.get',
      (id: string) => ({ ...extension(id) }),
      (id) => ({ id })
    ),
    setEnabled: op(
      'management.setEnabled',
      (id: string, enabled: boolean) => toggle(extension(id), enabled),
      (id, enabled) => ({ id, enabled })
    ),
    onEnabled: extensionEnabled.subscribe,
  };
  const browsingDataApi: ChromeApi['browsingData'] = {
    remove: op(
      'browsingData.remove',
      (_options: { origins: [string] }, _data: Partial<Record<SiteDataType, boolean>>) => {
        needs('browsingData');
      },
      (options, data) => ({ options, data })
    ),
  };

  return {
    scripting: {
      insertCSS: op(
        'scripting.insertCSS',
        (injection: { target: { tabId: number }; css: string }) => {
          hostFor(injection.target.tabId);
          const sheets = css.get(injection.target.tabId) ?? [];
          css.set(injection.target.tabId, [...sheets, injection.css]);
        },
        (i) => ({ tabId: i.target.tabId })
      ),
      removeCSS: op(
        'scripting.removeCSS',
        (injection: { target: { tabId: number }; css: string }) => {
          hostFor(injection.target.tabId);
          const sheets = [...(css.get(injection.target.tabId) ?? [])];
          const at = sheets.indexOf(injection.css);
          if (at >= 0) sheets.splice(at, 1);
          css.set(injection.target.tabId, sheets);
        },
        (i) => ({ tabId: i.target.tabId })
      ),
      executeScript: op(
        'scripting.executeScript',
        (injection: {
          target: { tabId: number; documentIds?: string[] };
          func: (...args: never[]) => unknown;
          args?: readonly unknown[];
        }) => {
          const tab = mustTab(injection.target.tabId);
          const hostUrl = tab.url || tab.pendingUrl || '';
          const hostGranted =
            hostUrl !== '' && [...grantedOrigins].some((g) => originCoversUrl(g, hostUrl));
          if (!allowScripting && !grantedScriptingTabs.has(tab.id) && !hostGranted) {
            throw new Error('Missing host permission for the tab');
          }
          scriptingCalls.push({
            tabId: injection.target.tabId,
            func: injection.func,
            args: injection.args,
          });
          if (injectionHandler) return injectionHandler(injection);
          // A document is replaced by navigation, so its id follows the URL.
          const documentId = `${tab.id}:${tab.pendingUrl || tab.url}`;
          if (injection.target.documentIds?.includes(documentId) === false) {
            throw new Error('No document with that id');
          }
          return [{ result: undefined, documentId }];
        },
        (injection) => ({ tabId: injection.target.tabId })
      ) as ChromeApi['scripting']['executeScript'],
    },
    action: {
      openPopup: op('action.openPopup', () => undefined),
      setBadgeText: op(
        'action.setBadgeText',
        (d: { text: string; tabId?: number }) => {
          if (d.tabId === undefined) badge.text = d.text;
          else tabBadges.set(mustTab(d.tabId).id, { text: d.text, url: mustTab(d.tabId).url });
        },
        (d) => d
      ),
      getBadgeText: op('action.getBadgeText', (d: { tabId?: number }) => {
        // Chrome forgets a tab's own badge when the tab goes to another page.
        const own = d.tabId === undefined ? undefined : tabBadges.get(mustTab(d.tabId).id);
        return own && own.url === mustTab(d.tabId as number).url ? own.text : badge.text;
      }),
      setBadgeBackgroundColor: op(
        'action.setBadgeBackgroundColor',
        (_d: { color: string; tabId?: number }) => undefined,
        (d) => d
      ),
      setTitle: op(
        'action.setTitle',
        (d: { title: string }) => {
          badge.title = d.title;
        },
        (d) => d
      ),
      getTitle: op('action.getTitle', (_d: Record<string, never>) => badge.title),
    },
    tabs: tabsApi,
    tabGroups: tabGroupsApi,
    windows: windowsApi,
    bookmarks: bookmarksApi,
    storage: {
      local: makeArea('local'),
      session: makeArea('session'),
      sync: makeArea('sync'),
      onChanged: storageChanged.subscribe,
    },
    omnibox: omniboxApi,
    commands: {
      async getAll() {
        return [...shortcuts].map(([name, shortcut]) => ({ name, shortcut }));
      },
    },
    runtime: {
      sendMessageToExtension: async (extensionId, message) => {
        const other = otherExtensions.get(extensionId);
        if (!other) {
          throw new Error('Could not establish connection. Receiving end does not exist.');
        }
        if (typeof other === 'object') return new Promise<never>(() => undefined);
        const reply = other(clone(message));
        return reply === undefined ? undefined : clone(reply);
      },
    },
    permissions: permissionsApi,
    sessions: sessionsApi,
    cookies: cookiesApi,
    management: managementApi,
    browsingData: browsingDataApi,
    notifications: notificationsApi,
    system: systemApi,
    offscreen: offscreenApi,
    alarms: alarmsApi,
    fake,
  };
}
