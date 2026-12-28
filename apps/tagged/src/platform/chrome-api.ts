import type { TagColor } from '../domain/db';

/**
 * The ChromeApi port (reset proposal §7.8, testability rule 1).
 *
 * Domain code depends on this interface and never imports `browser`/`chrome`. There are two
 * implementations: the real adapter over WXT's `browser` (`chrome-api.real.ts`) and an in-memory
 * fake (`chrome-api.fake.ts`). Both are held to the same behaviour by the contract suite
 * (`chrome-api.contract.ts`). Keep this small: only what M0b and M1 use.
 */

export const TAB_GROUP_ID_NONE = -1;

/** Subscribe to an event; the returned function unsubscribes. */
export type Subscribe<A extends unknown[]> = (listener: (...args: A) => void) => () => void;

export interface Tab {
  id: number;
  windowId: number;
  index: number;
  url?: string;
  title?: string;
  active: boolean;
  pinned: boolean;
  /** Group id, or `TAB_GROUP_ID_NONE` (-1) when ungrouped. */
  groupId?: number;
  /** `loading` while a navigation is in flight; `url` is the committed URL, `pendingUrl` the target. */
  status?: 'loading' | 'complete' | 'unloaded';
  pendingUrl?: string;
  favIconUrl?: string;
  /** Last time the tab was active, ms since epoch (Chrome 121+). Unreliable for discarded tabs. */
  lastAccessed?: number;
  /** The tab is playing sound (the speaker icon is showing). */
  audible?: boolean;
  /** The tab is in an incognito window. */
  incognito?: boolean;
  /** The tab's content was unloaded from memory (`tabs.discard`, Memory Saver). Its `status` is `unloaded`. */
  discarded?: boolean;
  /** Whether Chrome's automatic discarding (Memory Saver) may unload the tab. Chrome defaults it to true. */
  autoDiscardable?: boolean;
  /** The tab's audio is muted (`mutedInfo.muted`), by the user, an extension or Chrome. */
  muted?: boolean;
  /**
   * The split view this tab is one pane of (Chrome 140+). ABSENT when the browser has no split view
   * (feature-detect with `'splitViewId' in tab`, §7.16 rule 10); `SPLIT_VIEW_ID_NONE` when it has
   * the feature and the tab is not in a split.
   */
  splitViewId?: number;
  /** The tab that opened this one, while that tab is still open. */
  openerTabId?: number;
}

/** A cookie as the browser holds it. Its value is private: never log it or put it in History. */
export interface Cookie {
  name: string;
  value: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  /** `unspecified`: the site did not say. */
  sameSite: 'lax' | 'strict' | 'no_restriction' | 'unspecified';
  /** Seconds since epoch. Absent: until the browser closes. */
  expirationDate?: number;
  /** The host it belongs to; with a dot in front when its subdomains get it too. */
  domain?: string;
  /** Only that exact host gets it. */
  hostOnly?: boolean;
}

/** `tabs.SPLIT_VIEW_ID_NONE`: a tab that is not in a split view. */
export const SPLIT_VIEW_ID_NONE = -1;

/** What a save or tag action answers in a private window. */
export const PRIVATE_WINDOW_MESSAGE = "Tagged doesn't save anything from private windows.";

/**
 * Private-window tabs are left out of every `tabs.query` unless the caller asks (§7.16): what the
 * rest of Tagged never sees, it cannot list or store. Both adapters apply this.
 */
export function visibleTabs(tabs: Tab[], includePrivate: boolean | undefined): Tab[] {
  return includePrivate ? tabs : tabs.filter((t) => t.incognito !== true);
}

export interface TabQuery {
  /** Also return private-window tabs. Only to act on the tab the person is looking at. */
  includePrivate?: boolean;
  /** Chrome match pattern(s), e.g. `https://*.example.com/*` or `<all_urls>`. */
  url?: string | string[];
  windowId?: number;
  active?: boolean;
  pinned?: boolean;
  groupId?: number;
  /** The window the user last focused (what "current window" means inside a service worker). */
  lastFocusedWindow?: boolean;
}

export interface TabGroup {
  id: number;
  windowId: number;
  title?: string;
  color: TagColor;
  collapsed: boolean;
  shared?: boolean;
}

export interface TabGroupQuery {
  windowId?: number;
  title?: string;
  color?: TagColor;
  collapsed?: boolean;
}

export interface TabGroupUpdateProps {
  title?: string;
  color?: TagColor;
  collapsed?: boolean;
}

export interface TabCreateProps {
  url?: string;
  windowId?: number;
  active?: boolean;
  pinned?: boolean;
  index?: number;
  openerTabId?: number;
  /**
   * Chrome 155+: the new tab is created as the other pane of a split with this tab (which must be
   * unsplit and in the same window; `index`, if given, must be next to it). Pass it only when
   * `tabs.createSplit` exists: older browsers reject the property.
   */
  splitWithTabId?: number;
}

export interface TabUpdateProps {
  url?: string;
  active?: boolean;
  pinned?: boolean;
  /** `false` stops Chrome's automatic discarding of this tab; an explicit `tabs.discard` still works. */
  autoDiscardable?: boolean;
  /** Mutes or unmutes the tab's audio (no permission needed). */
  muted?: boolean;
}

export interface TabChangeInfo {
  url?: string;
  title?: string;
  /** The page's icon changed. */
  favIconUrl?: string;
  pinned?: boolean;
  status?: string;
  autoDiscardable?: boolean;
  /** The new mute state (Chrome reports `mutedInfo`; the adapter flattens it). */
  muted?: boolean;
  /** The tab started or stopped playing sound. */
  audible?: boolean;
  /** The tab joined or left a group (`TAB_GROUP_ID_NONE` when it left). */
  groupId?: number;
}

export interface BrowserWindow {
  id: number;
  focused: boolean;
  /** A private window. Absent on older adapters; treat absent as not incognito only with `type`. */
  incognito?: boolean;
  /** `normal` is a regular browser window; the rest (popup, devtools, app) are not session material. */
  type?: string;
  state?: 'normal' | 'minimized' | 'maximized' | 'fullscreen' | 'locked-fullscreen';
  /**
   * Bounds in screen coordinates (absent when the adapter does not report them). `windows.update`
   * accepts the same four to position windows (M3 compare-environments fallback, §7.15).
   */
  left?: number;
  top?: number;
  width?: number;
  height?: number;
}

export interface BookmarkNode {
  id: string;
  parentId?: string;
  index?: number;
  /** Absent for folders. */
  url?: string;
  title: string;
  /** Set on the top-level folders in recent Chrome (134+). Fallback: `OTHER_BOOKMARKS_FALLBACK_ID`. */
  folderType?: 'bookmarks-bar' | 'other' | 'mobile' | 'managed';
  dateAdded?: number;
  /** When Chrome last opened it. Absent: never, or before Chrome kept count (114). */
  dateLastUsed?: number;
}

export interface BookmarkCreateProps {
  parentId?: string;
  title?: string;
  /** Omit to create a folder. */
  url?: string;
  index?: number;
}

export interface BookmarkRemoveInfo {
  parentId: string;
  index: number;
}

export interface BookmarkMoveInfo {
  parentId: string;
  index: number;
  oldParentId: string;
  oldIndex: number;
}

export type StorageAreaName = 'local' | 'session' | 'sync';

export interface StorageArea {
  /** With no keys, returns everything. Missing keys are simply absent from the result. */
  get(keys?: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export interface StorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

export interface AlarmInfo {
  /** Absolute time in ms since epoch. */
  when?: number;
  delayInMinutes?: number;
  periodInMinutes?: number;
}

export interface Alarm {
  name: string;
  scheduledTime: number;
  periodInMinutes?: number;
}

/** A rectangle in screen coordinates. `left`/`top` are negative on screens left of or above the main one. */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: string;
  isPrimary: boolean;
  bounds: Rect;
  /** The bounds without the space the system keeps for its own bars. */
  workArea: Rect;
}

/** One processor's cumulative CPU times in ms (`system.cpu.getInfo`): they only ever grow while the machine runs. */
export interface CpuTimes {
  user: number;
  kernel: number;
  idle: number;
  total: number;
}

/** The offscreen document reasons Tagged uses (`BATTERY_STATUS` now; `WORKERS` joins it in M4). */
export type OffscreenReason = 'BATTERY_STATUS' | 'WORKERS';

export interface OmniboxSuggestResult {
  /** What `onInputEntered` receives as `text` when this row is chosen. */
  content: string;
  /** XML-marked-up text (`<match>`, `<dim>`, `<url>`); every other `&<>"'` must be escaped. */
  description: string;
  deletable?: boolean;
}

export type OmniboxDisposition = 'currentTab' | 'newForegroundTab' | 'newBackgroundTab';

/** An open tab on another of the person's signed-in devices. */
export interface DeviceTab {
  sessionId: string;
  url: string;
  title: string;
  /** Ms since epoch. */
  lastModified: number;
}

export interface Device {
  deviceName: string;
  tabs: DeviceTab[];
}

export interface ExtensionInfo {
  id: string;
  name: string;
  enabled: boolean;
  /** `extension`, `theme` or one of Chrome's app types. */
  type: string;
  mayDisable: boolean;
  /** `admin` means a policy installed it. */
  installType: string;
}

/** The `browsingData` types Tagged clears: each limited to exactly the origin, so never cookies. */
export type SiteDataType =
  | 'cacheStorage'
  | 'cache'
  | 'fileSystems'
  | 'indexedDB'
  | 'localStorage'
  | 'serviceWorkers';

export interface ChromeApi {
  /** Behind the OPTIONAL `sessions` permission: rejects without the grant. */
  sessions: {
    getDevices(): Promise<Device[]>;
  };
  tabs: {
    query(query: TabQuery): Promise<Tab[]>;
    /** Rejects when the tab does not exist. */
    get(tabId: number): Promise<Tab>;
    create(props: TabCreateProps): Promise<Tab>;
    update(tabId: number, props: TabUpdateProps): Promise<Tab>;
    /** Loads the page again, also when its address has a `#`. Rejects when the tab does not exist. */
    reload(tabId: number): Promise<void>;
    /** Rejects when any id does not exist. */
    remove(tabIds: number | number[]): Promise<void>;
    /**
     * Unloads a tab's content from memory (the tab stays in the strip and reloads when activated).
     * Rejects when the tab does not exist or Chrome refuses (see the contract suite for exactly
     * when). Chrome may swap the tab for a new one with a DIFFERENT id and fires `onReplaced`; the
     * resolved tab is the replacement. Resolves `undefined` if Chrome returns no tab.
     */
    discard(tabId: number): Promise<Tab | undefined>;
    onCreated: Subscribe<[tab: Tab]>;
    onUpdated: Subscribe<[tabId: number, changeInfo: TabChangeInfo, tab: Tab]>;
    onRemoved: Subscribe<
      [tabId: number, removeInfo: { windowId: number; isWindowClosing: boolean }]
    >;
    onActivated: Subscribe<[activeInfo: { tabId: number; windowId: number }]>;
    /** A tab was swapped for another (prerender, discard): `removedTabId`'s id is now `addedTabId`. */
    onReplaced: Subscribe<[addedTabId: number, removedTabId: number]>;
    /** A tab moved within its window (a move to another window does not fire this). */
    onMoved: Subscribe<[tabId: number]>;
    /**
     * Sends a message to the content scripts of a tab; no host access needed. Rejects when nothing
     * in the tab is listening.
     */
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
    /** Moves a tab (keeping its id) to another window or position. Rejects when it does not exist. */
    move(tabId: number, props: { windowId?: number; index: number }): Promise<Tab>;
    /** Adds one or more tabs to an existing group or creates a new group and returns its id. */
    group(options: {
      tabIds: number | number[];
      groupId?: number;
      createProperties?: { windowId?: number };
    }): Promise<number>;
    /** Removes one or more tabs from their groups, dropping empty groups automatically. */
    ungroup(tabIds: number | number[]): Promise<void>;
    /**
     * `tabs.createSplit` (Chrome 155+): the tabs must be adjacent, unsplit, and share window,
     * pinned state and group (§7.15). ABSENT unless the browser has it — feature-detect with
     * `typeof api.tabs.createSplit === 'function'` (§7.16 rule 10), never a version check.
     * Resolves once the split exists; the return shape of Chrome's call is deliberately not
     * modelled (M3 never reads it, and Chrome 155 is not available to verify against).
     */
    createSplit?(tabIds: [number, number]): Promise<void>;
    /** `tabs.unsplit` (Chrome 155+): the two panes become ordinary tabs. ABSENT like `createSplit`. */
    unsplit?(splitViewId: number): Promise<void>;
  };
  tabGroups: {
    /** Rejects when the group does not exist. */
    get(groupId: number): Promise<TabGroup>;
    query(query?: TabGroupQuery): Promise<TabGroup[]>;
    /**
     * Moves a whole group (its tabs keep their order) so its first tab sits at `index`
     * (`-1` = the end), optionally to another window. Rejects when the group does not exist.
     */
    move(groupId: number, props: { windowId?: number; index: number }): Promise<TabGroup>;
    /** Rejects when the group does not exist. */
    update(groupId: number, props: TabGroupUpdateProps): Promise<TabGroup>;
    /** A group's title, colour or collapsed state changed (by the user or by us). Carries the new state. */
    onUpdated: Subscribe<[group: TabGroup]>;
  };
  windows: {
    /** Rejects when the window does not exist. */
    get(windowId: number): Promise<BrowserWindow>;
    /** Every window of the profile, including private ones (when allowed) and non-normal types. */
    getAll(): Promise<BrowserWindow[]>;
    /** `tabId` moves that tab into the new window instead of opening a page in it. */
    create(props?: {
      url?: string;
      tabId?: number;
      focused?: boolean;
      type?: 'normal' | 'popup';
      width?: number;
      height?: number;
    }): Promise<BrowserWindow>;
    /**
     * `state: 'normal'` plus `left`/`top`/`width`/`height` positions and sizes the window
     * (Chrome's own combination for tiling, §7.15). Bounds are ignored while the window is
     * maximised or fullscreen; pass `state: 'normal'` with them, as the compare fallback does.
     */
    update(
      windowId: number,
      props: {
        focused?: boolean;
        left?: number;
        top?: number;
        width?: number;
        height?: number;
        state?: 'normal' | 'minimized' | 'maximized' | 'fullscreen';
      }
    ): Promise<BrowserWindow>;
    remove(windowId: number): Promise<void>;
    /** `WINDOW_ID_NONE` when focus leaves every browser window (devtools, popups, other apps). */
    onFocusChanged: Subscribe<[windowId: number]>;
  };
  bookmarks: {
    /** Rejects when the bookmark does not exist. */
    get(id: string): Promise<BookmarkNode>;
    /** Rejects when the id does not exist. */
    getChildren(id: string): Promise<BookmarkNode[]>;
    create(props: BookmarkCreateProps): Promise<BookmarkNode>;
    update(id: string, changes: { title?: string; url?: string }): Promise<BookmarkNode>;
    move(id: string, destination: { parentId: string; index?: number }): Promise<BookmarkNode>;
    /** Removes a bookmark or an EMPTY folder; rejects on a non-empty folder (as Chrome does). */
    remove(id: string): Promise<void>;
    /** Removes a folder and everything in it. Fires a single `onRemoved` for the folder. */
    removeTree(id: string): Promise<void>;
    /** String: matches title or URL substrings. Object: `url` is exact, `title` is exact. */
    search(query: string | { url?: string; title?: string }): Promise<BookmarkNode[]>;
    onRemoved: Subscribe<[id: string, removeInfo: BookmarkRemoveInfo]>;
    onChanged: Subscribe<[id: string, changeInfo: { title: string; url?: string }]>;
    /** A bookmark or folder was created (by us, the user, an import or Chrome Sync). */
    onCreated: Subscribe<[id: string, node: BookmarkNode]>;
    /** A bookmark or folder moved to another folder or position. A moved folder fires ONE event. */
    onMoved: Subscribe<[id: string, moveInfo: BookmarkMoveInfo]>;
    /** A bookmark import started: hundreds of `onCreated` events follow until `onImportEnded`. */
    onImportBegan: Subscribe<[]>;
    onImportEnded: Subscribe<[]>;
  };
  /** The manifest's keyboard commands. `shortcut` is '' until the person (or Chrome) binds one. */
  commands: {
    getAll(): Promise<Array<{ name: string; shortcut: string }>>;
  };
  /** Fixed worker-owned injection functions only; callers never supply source text. */
  scripting: {
    /** A fixed stylesheet only (§7.14); needs host access to the tab. */
    insertCSS(injection: { target: { tabId: number }; css: string }): Promise<void>;
    /** Removes one sheet inserted with the same `css`; resolves when there is none. */
    removeCSS(injection: { target: { tabId: number }; css: string }): Promise<void>;
    executeScript<Args extends unknown[], Result>(injection: {
      target: { tabId: number; documentIds?: string[] };
      func: (...args: Args) => Result;
      args?: Args;
    }): Promise<Array<{ result?: Result; documentId?: string }>>;
  };
  action: {
    openPopup(): Promise<void>;
    /** The toolbar button's badge and title. No permission beyond the `action` manifest key. */
    /** With `tabId`: only while that tab is in front, over the other one, until it goes elsewhere. */
    setBadgeText(details: { text: string; tabId?: number }): Promise<void>;
    /** With `tabId`: what shows on that tab, its own or everybody's. */
    getBadgeText(details: { tabId?: number }): Promise<string>;
    setBadgeBackgroundColor(details: { color: string; tabId?: number }): Promise<void>;
    setTitle(details: { title: string }): Promise<void>;
    getTitle(details: Record<string, never>): Promise<string>;
  };
  storage: Record<StorageAreaName, StorageArea> & {
    /** Fires in every context when any area changes (including changes made on another device for `sync`). */
    onChanged: Subscribe<[changes: Record<string, StorageChange>, area: StorageAreaName]>;
  };
  /**
   * The omnibox keyword (manifest `omnibox.keyword`, no permission). Chrome delivers these events
   * only after the user typed the keyword and a space, so the contract suite can check
   * subscription and `setDefaultSuggestion` but not delivery.
   */
  omnibox: {
    /** The row shown above the suggestions while the user types after the keyword (XML markup). */
    setDefaultSuggestion(suggestion: { description: string }): void;
    onInputStarted: Subscribe<[]>;
    /** `suggest` may be called once per input event; Chrome ignores calls for a stale input. */
    onInputChanged: Subscribe<[text: string, suggest: (results: OmniboxSuggestResult[]) => void]>;
    onInputEntered: Subscribe<[text: string, disposition: OmniboxDisposition]>;
    onInputCancelled: Subscribe<[]>;
  };
  runtime: {
    /**
     * Sends a message to ANOTHER extension (`runtime.sendMessage(extensionId, message)`). Resolves
     * its reply (`undefined` when it did not answer). Rejects when that extension is not installed
     * or has no `onMessageExternal` listener ("Could not establish connection. Receiving end does
     * not exist."), which real Chrome does promptly.
     */
    sendMessageToExtension(extensionId: string, message: unknown): Promise<unknown>;
  };
  /**
   * Optional permissions (§7.2). `request` must run inside a user gesture (a click handler in an
   * extension page), so the contract suite can only check `contains`: a request needs a person.
   * `origins` are match patterns (`http://localhost/*`); Chrome reports a held host permission by
   * subsuming the requested pattern (a granted `http://localhost/*` covers `http://localhost:8080/*`).
   */
  permissions: {
    contains(request: { permissions?: string[]; origins?: string[] }): Promise<boolean>;
    request(request: { permissions?: string[]; origins?: string[] }): Promise<boolean>;
    /** Resolves whether the permissions were removed. */
    remove(request: { permissions?: string[]; origins?: string[] }): Promise<boolean>;
    /** Access was taken away, by Tagged or in Chrome's own settings. */
    onRemoved: Subscribe<[]>;
  };
  /**
   * Cookies, behind the OPTIONAL `cookies` permission (§7.2, M3 profiles). Without the grant the
   * browser has no such API: `getAll`, `set` and `remove` reject, as `notifications.create` does. The
   * domain's profile applier checks `permissions.contains` first and fails with a clear message.
   */
  cookies: {
    /** The cookies a page at `url` is sent, HttpOnly ones too. Needs access to that host. */
    getAll(props: { url: string }): Promise<Cookie[]>;
    /** Every cookie of `domain` and of its subdomains that Tagged may see, whatever their path. */
    getAll(props: { domain: string }): Promise<Cookie[]>;
    /**
     * `domain`/`path` default to the ones `url` implies, as in Chrome. A date in the past deletes
     * exactly that cookie (Chrome then rejects, having stored nothing); `remove` takes every
     * cookie of that name a page at `url` is sent.
     */
    set(props: {
      url: string;
      name: string;
      value: string;
      domain?: string;
      path?: string;
      secure?: boolean;
      httpOnly?: boolean;
      sameSite?: 'lax' | 'strict' | 'no_restriction';
      expirationDate?: number;
    }): Promise<void>;
    /** Resolves `removed: false` when no cookie matched (Chrome's own answer). */
    remove(props: { url: string; name: string; domain?: string; path?: string }): Promise<{
      removed: boolean;
    }>;
  };
  /**
   * Desktop notifications, behind the OPTIONAL `notifications` permission. Without the grant the
   * browser has no such API: `create` rejects, and subscribing does nothing until it is granted.
   */
  notifications: {
    create(id: string, options: { title: string; message: string }): Promise<string>;
    clear(id: string): Promise<boolean>;
    onClicked: Subscribe<[notificationId: string]>;
  };
  /** `system.memory` and `system.cpu` (install-time permissions with no warning, §7.2). */
  system: {
    memory: {
      /** Bytes. `availableCapacity` is what the OS reports as available for new work. */
      getInfo(): Promise<{ capacity: number; availableCapacity: number }>;
    };
    cpu: {
      /** One entry per logical processor, with cumulative times (see `CpuTimes`). */
      getInfo(): Promise<{ processors: Array<{ usage: CpuTimes }> }>;
    };
    /** `system.display` (install permission, no warning): the screens, for window tiling (§7.15). */
    display: {
      getInfo(): Promise<DisplayInfo[]>;
    };
  };
  /**
   * The offscreen document (`offscreen` permission, no warning). Chrome allows ONE per extension:
   * `createDocument` rejects while one exists, `closeDocument` rejects when there is none. Callers
   * go through the manager in `domain/performance/offscreen.ts`, which owns that rule.
   */
  offscreen: {
    createDocument(props: {
      url: string;
      reasons: readonly OffscreenReason[];
      justification: string;
    }): Promise<void>;
    closeDocument(): Promise<void>;
    /** Whether an offscreen document exists right now (`runtime.getContexts`). */
    hasDocument(): Promise<boolean>;
  };
  /**
   * Other extensions, behind the OPTIONAL `management` permission (§7.14): every method but
   * `getSelf` rejects without the grant.
   */
  management: {
    getSelf(): Promise<ExtensionInfo>;
    getAll(): Promise<ExtensionInfo[]>;
    /** Rejects when the extension is not installed. */
    get(id: string): Promise<ExtensionInfo>;
    setEnabled(id: string, enabled: boolean): Promise<void>;
    /** Someone (the person, or us) turned an extension on. */
    onEnabled: Subscribe<[info: ExtensionInfo]>;
  };
  /** Behind the OPTIONAL `browsingData` permission: rejects without the grant. */
  browsingData: {
    remove(
      options: { origins: [string] },
      data: Partial<Record<SiteDataType, boolean>>
    ): Promise<void>;
  };
  alarms: {
    /** Resolves `undefined` when there is no alarm of that name. */
    get(name: string): Promise<Alarm | undefined>;
    create(name: string, info: AlarmInfo): Promise<void>;
    /** Resolves true when an alarm was cleared. */
    clear(name: string): Promise<boolean>;
    onAlarm: Subscribe<[alarm: Alarm]>;
  };
}

/** `windows.WINDOW_ID_NONE`: the id `windows.onFocusChanged` reports when no browser window has focus. */
export const WINDOW_ID_NONE = -1;

/** Chrome's fixed id for "Other bookmarks" (not guaranteed on other browsers). */
export const OTHER_BOOKMARKS_FALLBACK_ID = '2';
/** Root node id of the bookmark tree. */
export const BOOKMARKS_ROOT_ID = '0';

/** Resolves the "Other bookmarks" folder id: by `folderType`, else Chrome's fixed id. */
export async function getOtherBookmarksId(api: ChromeApi): Promise<string> {
  const roots = await api.bookmarks.getChildren(BOOKMARKS_ROOT_ID);
  const other = roots.find((n) => n.folderType === 'other');
  if (other) return other.id;
  const fallback = roots.find((n) => n.id === OTHER_BOOKMARKS_FALLBACK_ID);
  if (fallback) return fallback.id;
  throw new Error('Could not find the "Other bookmarks" folder');
}

/**
 * Whether `e` is Chrome's answer for a bookmark id that does not exist ("Can't find bookmark for
 * id."), as opposed to a transient failure. Code that DELETES or DETACHES something because a
 * bookmark looks gone must treat only this as gone, and abort on anything else.
 */
export const isBookmarkNotFound = (e: unknown): boolean =>
  /can't find bookmark|no node with id/i.test(e instanceof Error ? e.message : String(e));

/** Whether bookmark `id` exists (any kind of node). Rejects with anything that is not "not found". */
export async function bookmarkNodeExists(
  api: ChromeApi,
  id: string
): Promise<BookmarkNode | undefined> {
  try {
    return await api.bookmarks.get(id);
  } catch (e) {
    if (isBookmarkNotFound(e)) return undefined;
    throw e;
  }
}
