import { browser } from 'wxt/browser';
import type { TagColor } from '../domain/db';
import {
  type Alarm,
  type BookmarkNode,
  type BrowserWindow,
  type ChromeApi,
  type OmniboxDisposition,
  type StorageArea,
  type StorageAreaName,
  type StorageChange,
  type Subscribe,
  type Tab,
  type TabGroup,
  visibleTabs,
} from './chrome-api';

/** The real adapter over WXT's `browser`. The only module besides the entrypoints that imports it. */

type Listenable<A extends unknown[]> = {
  addListener(cb: (...args: A) => void): void;
  removeListener(cb: (...args: A) => void): void;
};

/** Adapts a browser event, optionally mapping its arguments, into a `Subscribe`. */
function subscribe<A extends unknown[], B extends unknown[] = A>(
  getEvent: () => Listenable<A>,
  map?: (...args: A) => B
): Subscribe<B> {
  return (listener) => {
    // Resolved on subscribe, not when the adapter is built: an API whose permission the manifest
    // doesn't hold (`browser.alarms` today) is undefined, and building the adapter must not throw.
    const event = getEvent();
    const wrapped = (...args: A) => {
      const mapped = map ? map(...args) : (args as unknown as B);
      listener(...mapped);
    };
    event.addListener(wrapped);
    return () => event.removeListener(wrapped);
  };
}

function toTab(t: {
  id?: number;
  windowId: number;
  index: number;
  url?: string;
  title?: string;
  active: boolean;
  pinned: boolean;
  groupId?: number;
  status?: string;
  pendingUrl?: string;
  favIconUrl?: string;
  lastAccessed?: number;
  audible?: boolean;
  incognito?: boolean;
  discarded?: boolean;
  autoDiscardable?: boolean;
  mutedInfo?: { muted?: boolean };
  splitViewId?: number;
  openerTabId?: number;
}): Tab {
  if (t.id === undefined) throw new Error('Tab has no id');
  return {
    id: t.id,
    windowId: t.windowId,
    index: t.index,
    url: t.url,
    title: t.title,
    active: t.active,
    pinned: t.pinned,
    groupId: t.groupId,
    status: t.status as Tab['status'],
    pendingUrl: t.pendingUrl,
    favIconUrl: t.favIconUrl,
    lastAccessed: t.lastAccessed,
    audible: t.audible,
    incognito: t.incognito,
    discarded: t.discarded,
    autoDiscardable: t.autoDiscardable,
    muted: t.mutedInfo?.muted === true,
    ...(t.openerTabId === undefined ? {} : { openerTabId: t.openerTabId }),
    // Chrome 140+ only: absent on older browsers, and the port keeps it absent (rule 10).
    ...('splitViewId' in t && typeof t.splitViewId === 'number'
      ? { splitViewId: t.splitViewId }
      : {}),
  };
}

function toTabGroup(g: {
  id: number;
  windowId: number;
  title?: string;
  color: string;
  collapsed: boolean;
  shared?: boolean;
}): TabGroup {
  return {
    id: g.id,
    windowId: g.windowId,
    title: g.title,
    color: g.color as TagColor,
    collapsed: g.collapsed,
    shared: g.shared,
  };
}

function toWindow(w: {
  id?: number;
  focused: boolean;
  incognito?: boolean;
  type?: string;
  state?: string;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
}): BrowserWindow {
  if (w.id === undefined) throw new Error('Window has no id');
  return {
    id: w.id,
    focused: w.focused,
    incognito: w.incognito,
    type: w.type,
    state: w.state as BrowserWindow['state'],
    // Screen bounds: present on real Chrome, absent on adapters that do not report them.
    ...(typeof w.left === 'number' ? { left: w.left } : {}),
    ...(typeof w.top === 'number' ? { top: w.top } : {}),
    ...(typeof w.width === 'number' ? { width: w.width } : {}),
    ...(typeof w.height === 'number' ? { height: w.height } : {}),
  };
}

function toNode(n: {
  id: string;
  parentId?: string;
  index?: number;
  url?: string;
  title: string;
  folderType?: string;
  dateAdded?: number;
  dateLastUsed?: number;
}): BookmarkNode {
  return {
    id: n.id,
    parentId: n.parentId,
    index: n.index,
    url: n.url,
    title: n.title,
    folderType: n.folderType as BookmarkNode['folderType'],
    dateAdded: n.dateAdded,
    dateLastUsed: n.dateLastUsed,
  };
}

function area(a: {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}): StorageArea {
  return {
    get: (keys) => a.get(keys ?? null),
    set: (items) => a.set(items),
    remove: (keys) => a.remove(keys),
  };
}

/** A small solid PNG: `notifications.create` requires an icon and the extension ships none yet. */
const NOTIFICATION_ICON =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAGUlEQVR4nGPwd3v6nxLMMGrAqAGjBgwXAwC/zHkf7/G+JwAAAABJRU5ErkJggg==';

/**
 * `notifications.onClicked` exists only once the optional permission is granted, which can happen
 * after this subscription (the person turns the toggle on later). So it attaches now if it can,
 * and again when `permissions.onAdded` fires.
 */
const subscribeNotificationClicks: Subscribe<[string]> = (listener) => {
  const wrapped = (id: string) => listener(id);
  let attached = false;
  const attach = () => {
    if (attached || !browser.notifications) return;
    browser.notifications.onClicked.addListener(wrapped);
    attached = true;
  };
  attach();
  const onAdded = () => attach();
  browser.permissions.onAdded.addListener(onAdded);
  return () => {
    browser.permissions.onAdded.removeListener(onAdded);
    if (attached) browser.notifications?.onClicked.removeListener(wrapped);
  };
};

const toExtension = (e: {
  id: string;
  name: string;
  enabled: boolean;
  type: string;
  mayDisable: boolean;
  installType: string;
}) => ({
  id: e.id,
  name: e.name,
  enabled: e.enabled,
  type: String(e.type),
  mayDisable: e.mayDisable,
  installType: String(e.installType),
});

/** `browser.management.getAll` and friends do not exist until the optional permission is granted. */
function management() {
  if (!browser.management?.getAll) throw new Error('The management permission is not granted');
  return browser.management;
}

/** As for notification clicks: attach now if the API is there, and again once it is granted. */
const subscribeExtensionEnabled: Subscribe<[info: ReturnType<typeof toExtension>]> = (listener) => {
  const wrapped = (e: Parameters<typeof toExtension>[0]) => listener(toExtension(e));
  let attached = false;
  const attach = () => {
    if (attached || !browser.management?.onEnabled) return;
    browser.management.onEnabled.addListener(wrapped as never);
    attached = true;
  };
  attach();
  const onAdded = () => attach();
  browser.permissions.onAdded.addListener(onAdded);
  return () => {
    browser.permissions.onAdded.removeListener(onAdded);
    if (attached) browser.management?.onEnabled.removeListener(wrapped as never);
  };
};

/**
 * `tabs.createSplit` (Chrome 155+) as an optional port method: present only when the browser
 * has it, so `typeof api.tabs.createSplit === 'function'` is a truthful feature detection
 * (§7.16 rule 10). The WXT types predate the API, hence the cast.
 */
function createSplitMethod(): Partial<ChromeApi['tabs']> {
  const tabs = browser.tabs as unknown as {
    createSplit?: (tabIds: [number, number]) => Promise<unknown>;
    unsplit?: (splitViewId: number) => Promise<unknown>;
  };
  const out: Partial<ChromeApi['tabs']> = {};
  if (typeof tabs.createSplit === 'function') {
    out.createSplit = async (tabIds) => {
      await tabs.createSplit?.(tabIds);
    };
  }
  if (typeof tabs.unsplit === 'function') {
    out.unsplit = async (splitViewId) => {
      await tabs.unsplit?.(splitViewId);
    };
  }
  return out;
}

export function createRealChromeApi(): ChromeApi {
  const areas = {} as Record<StorageAreaName, StorageArea>;
  for (const name of ['local', 'session', 'sync'] as const) {
    areas[name] = area(browser.storage[name]);
  }
  const storage: ChromeApi['storage'] = {
    ...areas,
    onChanged: subscribe(
      () => browser.storage.onChanged,
      (changes, areaName): [Record<string, StorageChange>, StorageAreaName] => [
        changes,
        areaName as StorageAreaName,
      ]
    ),
  };

  return {
    scripting: {
      insertCSS: async (injection) => {
        await browser.scripting.insertCSS(injection);
      },
      removeCSS: async (injection) => {
        await browser.scripting.removeCSS(injection);
      },
      executeScript: async (injection) => {
        const frames = await browser.scripting.executeScript(injection);
        // Chrome has already awaited the page function; the port exposes that value as Result.
        return frames.map((frame) => ({
          result: frame.result as never,
          documentId: frame.documentId,
        }));
      },
    },
    action: {
      openPopup: () => browser.action.openPopup(),
      setBadgeText: async (details) => {
        await browser.action.setBadgeText(details);
      },
      setBadgeBackgroundColor: async (details) => {
        await browser.action.setBadgeBackgroundColor(details);
      },
      getBadgeText: (details) => browser.action.getBadgeText(details),
      setTitle: async (details) => {
        await browser.action.setTitle(details);
      },
      getTitle: (details) => browser.action.getTitle(details),
    },
    tabs: {
      query: async ({ includePrivate, ...q }) =>
        visibleTabs((await browser.tabs.query(q)).map(toTab), includePrivate),
      get: async (id) => toTab(await browser.tabs.get(id)),
      create: async (props) => toTab(await browser.tabs.create(props)),
      update: async (id, props) => {
        const tab = await browser.tabs.update(id, props);
        if (!tab) throw new Error(`No tab with id: ${id}.`);
        return toTab(tab);
      },
      reload: async (id) => {
        await browser.tabs.reload(id);
      },
      remove: (ids) => browser.tabs.remove([ids].flat()),
      discard: async (id) => {
        const tab = await browser.tabs.discard(id);
        return tab ? toTab(tab) : undefined;
      },
      onCreated: subscribe(
        () => browser.tabs.onCreated,
        (t) => [toTab(t)]
      ),
      onUpdated: subscribe(
        () => browser.tabs.onUpdated,
        (id, info, t) => [
          id,
          info.mutedInfo ? { ...info, muted: info.mutedInfo.muted === true } : info,
          toTab(t),
        ]
      ),
      onRemoved: subscribe(() => browser.tabs.onRemoved),
      onActivated: subscribe(
        () => browser.tabs.onActivated,
        ({ tabId, windowId }) => [{ tabId, windowId }]
      ),
      onReplaced: subscribe(() => browser.tabs.onReplaced),
      onMoved: subscribe(
        () => browser.tabs.onMoved,
        (tabId) => [tabId]
      ),
      sendMessage: (tabId, message) => browser.tabs.sendMessage(tabId, message),
      move: async (tabId, props) => {
        const moved = await browser.tabs.move(tabId, props);
        const tab = Array.isArray(moved) ? moved[0] : moved;
        if (!tab) throw new Error(`No tab with id: ${tabId}.`);
        return toTab(tab);
      },
      group: async (options) => {
        const ids = [options.tabIds].flat();
        if (ids.length === 0) throw new Error('No tabs specified.');
        const tabIds = ids.length === 1 ? (ids[0] as number) : (ids as [number, ...number[]]);
        return browser.tabs.group({
          tabIds,
          ...(options.groupId !== undefined ? { groupId: options.groupId } : {}),
          ...(options.createProperties !== undefined
            ? { createProperties: options.createProperties }
            : {}),
        });
      },
      ungroup: async (tabIds) => {
        const ids = [tabIds].flat();
        if (ids.length === 0) throw new Error('No tabs specified.');
        const arg = ids.length === 1 ? (ids[0] as number) : (ids as [number, ...number[]]);
        await browser.tabs.ungroup(arg);
      },
      // Chrome 155+ only: the property is defined only when the browser has it, so
      // `typeof api.tabs.createSplit === 'function'` is a truthful feature detection (§7.16 rule 10).
      ...createSplitMethod(),
    },
    tabGroups: {
      get: async (groupId) => toTabGroup(await browser.tabGroups.get(groupId)),
      query: async (query = {}) => (await browser.tabGroups.query(query)).map(toTabGroup),
      update: async (groupId, props) => {
        const updated = await browser.tabGroups.update(groupId, props);
        if (!updated) throw new Error(`No group with id: ${groupId}.`);
        return toTabGroup(updated);
      },
      move: async (groupId, props) => {
        const moved = await browser.tabGroups.move(groupId, props);
        if (!moved) throw new Error(`No group with id: ${groupId}.`);
        return toTabGroup(moved);
      },
      onUpdated: subscribe(
        () => browser.tabGroups.onUpdated,
        (g): [TabGroup] => [toTabGroup(g)]
      ),
    },
    windows: {
      get: async (id) => toWindow(await browser.windows.get(id)),
      getAll: async () => (await browser.windows.getAll()).map(toWindow),
      create: async (props) => {
        const w = await browser.windows.create(props);
        if (!w) throw new Error('windows.create returned no window');
        return toWindow(w);
      },
      update: async (id, props) => toWindow(await browser.windows.update(id, props)),
      remove: async (id) => {
        await browser.windows.remove(id);
      },
      onFocusChanged: subscribe(() => browser.windows.onFocusChanged),
    },
    bookmarks: {
      get: async (id) => {
        const [node] = await browser.bookmarks.get(id);
        if (!node) throw new Error(`Can't find bookmark for id.`);
        return toNode(node);
      },
      getChildren: async (id) => (await browser.bookmarks.getChildren(id)).map(toNode),
      create: async (props) => toNode(await browser.bookmarks.create(props)),
      update: async (id, changes) => toNode(await browser.bookmarks.update(id, changes)),
      move: async (id, destination) => toNode(await browser.bookmarks.move(id, destination)),
      remove: (id) => browser.bookmarks.remove(id),
      removeTree: (id) => browser.bookmarks.removeTree(id),
      search: async (q) => (await browser.bookmarks.search(q)).map(toNode),
      onRemoved: subscribe(
        () => browser.bookmarks.onRemoved,
        (id, info) => [id, { parentId: info.parentId, index: info.index }]
      ),
      onChanged: subscribe(
        () => browser.bookmarks.onChanged,
        (id, info) => [id, { title: info.title, url: info.url }]
      ),
      onCreated: subscribe(
        () => browser.bookmarks.onCreated,
        (id, node): [string, BookmarkNode] => [id, toNode(node)]
      ),
      onMoved: subscribe(
        () => browser.bookmarks.onMoved,
        (id, info) => [
          id,
          {
            parentId: info.parentId,
            index: info.index,
            oldParentId: info.oldParentId,
            oldIndex: info.oldIndex,
          },
        ]
      ),
      onImportBegan: subscribe(() => browser.bookmarks.onImportBegan),
      onImportEnded: subscribe(() => browser.bookmarks.onImportEnded),
    },
    storage,
    omnibox: {
      setDefaultSuggestion: (suggestion) => browser.omnibox.setDefaultSuggestion(suggestion),
      onInputStarted: subscribe(() => browser.omnibox.onInputStarted),
      onInputChanged: subscribe(() => browser.omnibox.onInputChanged),
      onInputEntered: subscribe(
        () => browser.omnibox.onInputEntered,
        (text, disposition): [string, OmniboxDisposition] => [
          text,
          disposition as OmniboxDisposition,
        ]
      ),
      onInputCancelled: subscribe(() => browser.omnibox.onInputCancelled),
    },
    commands: {
      getAll: async () =>
        (await browser.commands.getAll()).map((c) => ({
          name: c.name ?? '',
          shortcut: c.shortcut ?? '',
        })),
    },
    runtime: {
      sendMessageToExtension: (extensionId, message) =>
        browser.runtime.sendMessage(extensionId, message),
    },
    sessions: {
      getDevices: async () => {
        // `browser.sessions` does not exist until the optional permission is granted.
        if (!browser.sessions) throw new Error('The sessions permission is not granted');
        const devices = await browser.sessions.getDevices();
        return devices.map((d) => ({
          deviceName: d.deviceName,
          tabs: d.sessions.flatMap((s) =>
            (s.tab ? [s.tab] : (s.window?.tabs ?? [])).flatMap((t) =>
              t.sessionId && t.url
                ? [
                    {
                      sessionId: t.sessionId,
                      url: t.url,
                      title: t.title ?? t.url,
                      lastModified: s.lastModified * 1000,
                    },
                  ]
                : []
            )
          ),
        }));
      },
    },
    permissions: {
      contains: (request) => browser.permissions.contains(request as never),
      request: (request) => browser.permissions.request(request as never),
      remove: (request) => browser.permissions.remove(request as never),
      onRemoved: subscribe(
        () => browser.permissions.onRemoved,
        () => []
      ),
    },
    cookies: {
      getAll: async (props: { url: string } | { domain: string }) => {
        if (!browser.cookies) throw new Error('The cookies permission is not granted');
        return (await browser.cookies.getAll(props)).map((c) => ({
          name: c.name,
          value: c.value,
          path: c.path,
          secure: c.secure,
          httpOnly: c.httpOnly,
          sameSite: c.sameSite,
          domain: c.domain,
          hostOnly: c.hostOnly,
          ...(c.expirationDate === undefined ? {} : { expirationDate: c.expirationDate }),
        }));
      },
      set: async (props) => {
        // `browser.cookies` does not exist until the optional permission is granted.
        if (!browser.cookies) throw new Error('The cookies permission is not granted');
        const set = await browser.cookies.set(props);
        if (!set) throw new Error('cookies.set did not store the cookie');
      },
      remove: async (props) => {
        if (!browser.cookies) throw new Error('The cookies permission is not granted');
        // @types/chrome 0.1.32 wrongly types the result as CookieDetails; Chrome returns
        // `{ removed, cookie }`, which is what the port models.
        const result = (await browser.cookies.remove(props)) as unknown as { removed?: boolean };
        return { removed: result?.removed === true };
      },
    },
    notifications: {
      create: async (id, options) => {
        // `browser.notifications` does not exist until the optional permission is granted.
        if (!browser.notifications) throw new Error('The notifications permission is not granted');
        return browser.notifications.create(id, {
          type: 'basic',
          iconUrl: NOTIFICATION_ICON,
          title: options.title,
          message: options.message,
        });
      },
      clear: async (id) => (browser.notifications ? browser.notifications.clear(id) : false),
      onClicked: subscribeNotificationClicks,
    },
    management: {
      getSelf: async () => toExtension(await browser.management.getSelf()),
      getAll: async () => (await management().getAll()).map(toExtension),
      get: async (id) => toExtension(await management().get(id)),
      setEnabled: async (id, enabled) => {
        await management().setEnabled(id, enabled);
      },
      onEnabled: subscribeExtensionEnabled,
    },
    browsingData: {
      remove: async (options, data) => {
        if (!browser.browsingData) throw new Error('The browsingData permission is not granted');
        await browser.browsingData.remove(options as never, data as never);
      },
    },
    system: {
      memory: { getInfo: () => browser.system.memory.getInfo() },
      display: {
        getInfo: async () =>
          (await browser.system.display.getInfo()).map((d) => ({
            id: d.id,
            isPrimary: d.isPrimary,
            bounds: d.bounds,
            workArea: d.workArea,
          })),
      },
      cpu: {
        getInfo: async () => {
          const info = await browser.system.cpu.getInfo();
          return {
            processors: info.processors.map((p) => ({
              usage: {
                user: p.usage.user,
                kernel: p.usage.kernel,
                idle: p.usage.idle,
                total: p.usage.total,
              },
            })),
          };
        },
      },
    },
    offscreen: {
      createDocument: (props) =>
        browser.offscreen.createDocument({
          url: props.url,
          reasons: [...props.reasons] as never,
          justification: props.justification,
        }),
      closeDocument: () => browser.offscreen.closeDocument(),
      hasDocument: async () =>
        (await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT' as never] }))
          .length > 0,
    },
    alarms: {
      get: async (name) => {
        const a = await browser.alarms.get(name);
        return a
          ? { name: a.name, scheduledTime: a.scheduledTime, periodInMinutes: a.periodInMinutes }
          : undefined;
      },
      create: async (name, info) => {
        await browser.alarms.create(name, info);
      },
      clear: (name) => browser.alarms.clear(name),
      onAlarm: subscribe(
        () => browser.alarms.onAlarm,
        (a): [Alarm] => [
          { name: a.name, scheduledTime: a.scheduledTime, periodInMinutes: a.periodInMinutes },
        ]
      ),
    },
  };
}
