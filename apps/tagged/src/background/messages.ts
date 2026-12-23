import {
  ADOPT_LOCK,
  type AdoptedSelection,
  type AdoptProgress,
  type AdoptResult,
  applyTitleTags,
  dismissNotice,
  type FolderNode,
  folderTree,
  getNotice,
  loadSelection,
  type Notice,
  readProgress,
  setAdoption,
  syncTitlesForPages,
} from '../domain/bookmarks';
import {
  type ActiveGroupContext,
  isValidCommandId,
  listCommands,
  MAX_RESTORE_GROUPS_IN_PALETTE,
  type PaletteCommandId,
  type PaletteCommandItem,
  parseRestoreGroupId,
} from '../domain/commands';
import {
  buildExport,
  type ImportOutcome,
  importExport,
  RESET_CONFIRM,
  type ResetResult,
  resetData,
} from '../domain/data';
import type { TagColor, TaggedDb } from '../domain/db';
import {
  flaggedDuplicateIds,
  type NoTwinsState,
  readNoTwinsState,
  refreshNoTwins,
} from '../domain/duplicates';
import { groupUngroupedTabs, summariseGrouping, undoGrouping } from '../domain/groups';
import { formatMarkdownLink, formatMarkdownLinks } from '../domain/markdown';
import { focusTab, type MruTracker } from '../domain/mru';
import {
  ArchiveIndex,
  type ParsedQuery,
  parse,
  type RankedResult,
  rank,
  resolveArchive,
} from '../domain/palette';
import {
  createPerformanceRuntime,
  FLAG_ACTIONS,
  type FlagAction,
  type FlagActionResult,
  flaggedTabIds,
  type LowPowerState,
  type PerformanceRuntime,
  type PerformanceStatus,
  type PerformanceView,
} from '../domain/performance';
import { clearRetrievals, type RetrievalStats, readRetrievalStats } from '../domain/retrieval';
import type {
  GroupSettings,
  PerformancePatch,
  PerformanceSettings,
  SearchSettings,
  SettingsSection,
  ShelfSettings,
  TagsSettings,
} from '../domain/settings';
import {
  type DuplicateSettings,
  InvalidSettingsError,
  readDuplicateSettings,
  readGroupSettings,
  readSection,
  updateDuplicateSettings,
  updateGroupSettings,
  updatePerformanceSettings,
  updateSection,
  updateShelfSettings,
  validateDuplicatePatch,
  validateGroupPatch,
  validatePerformancePatch,
  validateSectionPatch,
  validateShelfPatch,
} from '../domain/settings';
import {
  dismissGroupsNotice,
  moveFirstSeen,
  runShelfSweep,
  type ShelfPreview,
  type ShelfSweepResult,
  type ShelveOneResult,
  shelfPreview,
  shelfWarnings,
  shelveOneTab,
  summariseShelveOne,
  summariseSweep,
  type UndoResult,
  undoShelf,
} from '../domain/shelf';
import { syncShelfAlarm } from '../domain/shelf/schedule';
import {
  compileSitePattern,
  createSiteRegistry,
  InvalidSiteRuleError,
  MAX_PATTERN_LENGTH,
  SitePatternError,
  type SiteRegistry,
  type SiteResolution,
  validateSitePattern,
} from '../domain/sites';
import { siteStashOptions } from '../domain/sites/stash-options';
import type { SiteRule } from '../domain/sites/types';
import { MAX_DESCRIPTION } from '../domain/sites/types';
import {
  cancelSnooze,
  createSnooze,
  listSnoozes,
  type SnoozePreset,
  type SnoozeRequest,
  type SnoozeResult,
  sleepingKeys,
  snoozePresets,
  takeBackBadge,
  validWakeAt,
  wakeDueSnoozes,
} from '../domain/snooze';
import { restoreStashedGroup, stashGroup, stashTabs, stashWindow } from '../domain/stash';
import { type SuspendSkipReason, summariseSuspend, suspendTabs } from '../domain/suspend';
import { siteOf, suggestTags, suggestTagsForUrl, tagPage } from '../domain/tags';
import { normalisedKey } from '../domain/url-key';
import {
  type ChromeApi,
  PRIVATE_WINDOW_MESSAGE,
  TAB_GROUP_ID_NONE,
  type Tab,
} from '../platform/chrome-api';
import { createInMemoryLockManager, type LockManager, STASH_LOCK } from '../platform/locks';
import {
  BULK_CLOSE_COMMANDS,
  type BulkCommandReply,
  runBulkClose,
  runBulkUndo,
  runBulkUndoLast,
  runMoveSite,
  runSort,
} from './bulk';
import { jumpToPreviousTab, stashSummaryDetails, summariseStash } from './commands';
import { openArchivePage } from './open';
import {
  getPopoverCapability,
  POPOVER_PORT_NAME,
  type PopoverMode,
  removePopoverFrame,
  revokePopoverCapability,
  revokePopoverCapabilityIfHashMatches,
} from './popover';
import {
  deleteSnapshot,
  listSnapshotSummaries,
  type RestoreReply,
  runRestoreLast,
  runSnapshotNow,
  runSnapshotRestore,
  runSnapshotTabRestore,
  type SnapshotDetail,
  type SnapshotSummary,
  snapshotDetail,
} from './snapshots';

/**
 * The only runtime-message API used by Tagged's extension pages. The popover's shape checks are
 * necessary but not sufficient (a web page can embed a web-accessible iframe), so every popover
 * call additionally proves the per-tab, per-injection capability minted by `open-palette`.
 * Errors are short codes, never exception messages or capability-bearing URLs.
 */
export const MESSAGE_TYPE = 'tagged';

export type ResultTarget = { kind: 'tab'; tabId: number } | { kind: 'archive'; key: string };

export interface PopoverTagTarget {
  key: string;
  url: string;
  title: string;
  tagNames: string[];
}

export interface PopoverContext {
  mode: PopoverMode;
  tabId: number;
  target?: PopoverTagTarget;
  /** Why this page has no tag target, when there is something better to say than "cannot". */
  refusal?: string;
}

export interface MessageMap {
  'palette.query': {
    args: { input: string; chips?: string[] };
    result: {
      query: ParsedQuery;
      results: RankedResult[];
      tagColors: Record<string, TagColor>;
      popoverContext?: PopoverContext;
      /** The worker's clock, so a Shelf badge and the worker agree on "now" (and `setNow`). */
      now?: number;
    };
  };
  'results.open': {
    args: { target: ResultTarget; newTab?: boolean };
    result: { tabId: number; url: string; kind: 'tab' | 'archive' };
  };
  'stash.tabs': {
    args: { tabIds: number[] };
    result: { summary: string; stashed: number };
  };
  'popover.close': { args: Record<string, never>; result: { closed: true } };
  'tags.tagPage': {
    args: { url: string; title?: string; tags: string[] };
    result: { key: string; tags: string[] };
  };
  'tags.suggest': {
    args: { prefix: string; limit?: number };
    result: Array<{ name: string; color: TagColor; count: number }>;
  };
  'tags.suggestForPage': {
    /** Tags other pages on the same site carry, minus the page's own. Empty when the setting is off. */
    args: { url: string; limit?: number };
    result: Array<{ name: string; color: TagColor; count: number; scope: 'host' | 'domain' }>;
  };
  'sites.list': {
    args: Record<string, never>;
    result: {
      rules: Array<SiteRule & { description: string }>;
      localOnly: string[];
      syncOk: boolean;
      /** Stored rules that could not be used and were ignored (shown as a warning). */
      invalid: number;
    };
  };
  'sites.save': {
    /** Create (no `id`) or update a rule; the description is stored on this device. */
    args: { id?: string; rule: unknown; description?: string };
    result: { rule: SiteRule; synced: boolean; error?: string };
  };
  'sites.delete': { args: { id: string }; result: { deleted: boolean } };
  'sites.resolve': {
    /** The "Which rule applies?" box: what each field resolves to for a URL, and which rule decided it. */
    args: { url: string };
    result: {
      fields: SiteResolution['fields'];
      sources: SiteResolution['sources'];
      matched: Array<{ id: string; pattern: string; name?: string }>;
      private: boolean;
    };
  };
  'sites.matchCount': {
    args: { pattern: string };
    result: { ok: boolean; error?: string; count: number };
  };
  'sites.markPrivate': {
    /** The one `sites.*` op the palette may use: make a host private. */
    args: { url: string };
    result: {
      rule: SiteRule;
      created: boolean;
      synced: boolean;
      /** Set when a narrower `private: false` rule keeps this very URL public. */
      stillPublicBy?: { id: string; pattern: string };
    };
  };
  'duplicates.get': {
    args: Record<string, never>;
    result: {
      settings: DuplicateSettings;
      noTwins: { installed: boolean; dedupeEnabled: boolean; version?: string };
    };
  };
  'duplicates.set': {
    args: { patch: Partial<DuplicateSettings> };
    result: { settings: DuplicateSettings };
  };
  'duplicates.refresh': {
    args: Record<string, never>;
    result: { noTwins: { installed: boolean; dedupeEnabled: boolean; version?: string } };
  };
  'tags.defaultsForPage': {
    /** The tags a site rule pre-fills for this page (empty for a private page or when no rule has any). */
    args: { url: string };
    result: { tags: string[] };
  };
  'tabs.suspend': {
    /** `tabs.discard` for each id; the active tab, pinned-or-not audible tabs etc. are skipped with a reason. */
    args: { tabIds: number[]; forceAudible?: boolean };
    result: { summary: string; suspended: number; skipped: SuspendSkipped[] };
  };
  'commands.list': {
    args: { filter: string };
    result: { commands: PaletteCommandItem[] };
  };
  'commands.run': {
    /** `confirm` answers a `confirm` prompt of an earlier reply (its `token`). */
    args: { id: PaletteCommandId; confirm?: string };
    result: {
      summary: string;
      clipboardText?: string;
      closeSurface?: boolean;
      /** Above 10 tabs, or a restore: show the prompt; Enter runs the command again with the token. */
      confirm?: BulkCommandReply['confirm'];
      /** After a bulk close: Undo (`tabs.bulkUndo`) brings exactly those tabs back. */
      undo?: BulkCommandReply['undo'];
    };
  };
  'tabs.bulkUndo': {
    args: { id: string };
    result: { summary: string; restored: number };
  };
  'snooze.presets': {
    args: { locale?: string };
    result: { presets: SnoozePreset[]; badge: number };
  };
  'snooze.create': {
    /** Exactly one of `tabIds` and `scope` (the palette's own tab or its group), plus `wakeAt`. */
    args: { tabIds?: number[]; scope?: 'tab' | 'group'; wakeAt: number };
    result: { summary: string; result: SnoozeResult };
  };
  'snooze.list': { args: Record<string, never>; result: { snoozes: SnoozeView[] } };
  'snooze.cancel': { args: { id: string }; result: { summary: string } };
  'snooze.wakeNow': { args: { id: string }; result: { summary: string; reopened: number } };
  'groups.settings.get': { args: Record<string, never>; result: { settings: GroupSettings } };
  'groups.settings.set': {
    args: { patch: Partial<GroupSettings> };
    result: { settings: GroupSettings };
  };
  /** Low power and the flagged count: the one read-only op the popup may call. */
  'performance.status': { args: Record<string, never>; result: PerformanceStatus };
  'performance.get': { args: Record<string, never>; result: { view: PerformanceView } };
  'performance.set': {
    args: { patch: PerformancePatch };
    result: { settings: PerformanceSettings };
  };
  /** Suspend / shelve the untagged / dismiss the flagged tabs. */
  'performance.flagged': { args: { action: FlagAction }; result: FlagActionResult };
  'performance.lowPower': {
    args: { on: boolean };
    result: { summary: string; state: LowPowerState };
  };
  'snapshots.list': {
    args: Record<string, never>;
    result: { snapshots: SnapshotSummary[]; usage: { count: number; bytes: number } };
  };
  'snapshots.get': { args: { id: string }; result: { snapshot: SnapshotDetail } };
  'snapshots.restore': {
    args: { id: string; windowIds?: number[]; confirmed?: boolean };
    result: RestoreReply;
  };
  'snapshots.restoreTab': {
    args: { id: string; windowId: number; tabIndex: number };
    result: { status: string; summary: string };
  };
  'snapshots.delete': { args: { id: string }; result: { deleted: boolean } };
  'shelf.state': { args: Record<string, never>; result: ShelfPreview };
  'shelf.groupsNotice.dismiss': { args: Record<string, never>; result: { dismissed: true } };
  'shelf.sweep': {
    args: Record<string, never>;
    result: { summary: string; result: ShelfSweepResult };
  };
  'shelf.shelve': {
    args: { tabId: number };
    result: { summary: string; result: ShelveOneResult };
  };
  'shelf.undo': {
    /** Omit `id` to undo the most recent shelved tab. */
    args: { id?: string };
    result: { summary: string; result: UndoResult };
  };
  'shelf.settings.set': {
    args: { patch: Partial<ShelfSettings> };
    result: { settings: ShelfSettings };
  };
  'settings.get': {
    args: Record<string, never>;
    result: { tags: TagsSettings; search: SearchSettings };
  };
  'settings.set': {
    args: { section: SettingsSection; patch: Partial<TagsSettings> | Partial<SearchSettings> };
    result: { tags: TagsSettings; search: SearchSettings; titles?: { rewritten: number } };
  };
  'retrieval.stats': {
    args: Record<string, never>;
    result: RetrievalStats & { enabled: boolean };
  };
  'retrieval.clear': { args: Record<string, never>; result: { cleared: true } };
  'adopt.get': {
    args: Record<string, never>;
    result: { selection: AdoptedSelection; progress: AdoptProgress; last?: AdoptResult };
  };
  'adopt.tree': { args: Record<string, never>; result: { folders: FolderNode[] } };
  'adopt.set': {
    args: { all: boolean; folderIds: string[] };
    result: { selection: AdoptedSelection; result: AdoptResult };
  };
  'adopt.status': { args: Record<string, never>; result: { progress: AdoptProgress } };
  'data.export': {
    args: Record<string, never>;
    result: {
      json: string;
      filename: string;
      counts: { tags: number; pages: number; stashedGroups: number };
    };
  };
  'data.import': { args: { json: string; includeSettings: boolean }; result: ImportOutcome };
  'data.reset': { args: { confirm: string }; result: ResetResult };
  'data.notice': { args: Record<string, never>; result: { notice: Notice | null } };
  'data.notice.dismiss': { args: { id: string }; result: { dismissed: boolean } };
}

/** What the Snoozed view shows of a sleeping snooze. */
export interface SnoozeView {
  id: string;
  wakeAt: number;
  createdAt: number;
  group?: { title: string; color: string };
  items: Array<{ url: string; title: string }>;
  /** The wake gave up after repeated errors: it stays here with its bookmark, "Wake now" retries. */
  failed?: boolean;
}

export type SuspendSkipped = { tabId: number; reason: SuspendSkipReason };
export type MessageOp = keyof MessageMap;

export interface MessageRequest<K extends MessageOp = MessageOp> {
  type: typeof MESSAGE_TYPE;
  op: K;
  args: MessageMap[K]['args'];
}

export type MessageResponse<K extends MessageOp = MessageOp> =
  | { ok: true; value: MessageMap[K]['result'] }
  | {
      ok: false;
      error: 'rejected' | 'unknown-op' | 'bad-request' | 'failed' | 'not-found' | 'private-window';
    };

export const DEFAULT_ALLOWED_PAGES = ['/tagged.html', '/popup.html', '/popover.html'] as const;

export interface SenderPolicy {
  extensionId: string;
  origin: string;
  allowedPages?: readonly string[];
  /**
   * Pages that may call the full-tab-only ops: `shelf.*`, `settings.*` and `retrieval.*`. An
   * allowlist: default is the full tab only.
   *
   * `snapshots.*` (list, get, restore, restoreTab, delete) is full-tab only too; the palette's
   * "Restore last snapshot" is a command that asks for confirmation instead.
   *
   * Bulk close (`commands.run` close-site / close-site-all / close-right / close-others) is also
   * reachable from the popover, and it is destructive. Accepted (review M2-3): the popover is our
   * own extension page, opened by the user's own shortcut; the host tab is protected; a snapshot
   * and an Undo cover every close, and above 10 tabs a 60 s confirmation is required.
   *
   * Every other op is open to all of `allowedPages`. That includes `tabs.bulkUndo`,
   * `tabs.suspend` and
   * `tags.suggestForPage`, so a granted popover can suspend arbitrary tab ids (the active tab is
   * skipped) and probe tag suggestions by URL. Accepted, as with `stash.tabs`: the popover is the
   * palette, which already acts on any open tab.
   */
  shelfPages?: readonly string[];
}

export const DEFAULT_SHELF_PAGES = ['/tagged.html'] as const;

/** URL.origin is "null" for chrome-extension: in some runtimes, so compare scheme and host. */
export function originOf(url: string): string | undefined {
  try {
    const u = new URL(url);
    return u.host ? `${u.protocol}//${u.host}` : undefined;
  } catch {
    return undefined;
  }
}

export interface SenderLike {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  tab?: unknown;
}

/**
 * `/popup.html` must be the toolbar popup (no tab); `/tagged.html` a top-level tab; the popover a
 * child frame in a tab. Extra pages (only the e2e harness) are top-level. A dynamic WAR origin is
 * accepted only for popover.html when Chrome separately reports our real extension origin.
 */
const PAGE_RULES: Record<
  string,
  { frame: 'top' | 'child'; tab: 'forbidden' | 'required' | 'any' }
> = {
  '/popup.html': { frame: 'top', tab: 'forbidden' },
  '/tagged.html': { frame: 'top', tab: 'required' },
  '/popover.html': { frame: 'child', tab: 'required' },
};
const DEFAULT_RULE = { frame: 'top', tab: 'any' } as const;

export function isTrustedSender(sender: SenderLike | undefined, policy: SenderPolicy): boolean {
  if (!sender || sender.id !== policy.extensionId || typeof sender.url !== 'string') return false;
  let url: URL;
  try {
    url = new URL(sender.url);
  } catch {
    return false;
  }
  const origin = originOf(sender.url);
  const dynamicPopover =
    url.pathname === '/popover.html' &&
    url.protocol === 'chrome-extension:' &&
    sender.origin !== undefined &&
    originOf(sender.origin) === policy.origin;
  if (origin === undefined || (origin !== policy.origin && !dynamicPopover)) return false;
  if (sender.origin !== undefined && originOf(sender.origin) !== policy.origin) return false;
  if (!(policy.allowedPages ?? DEFAULT_ALLOWED_PAGES).includes(url.pathname)) return false;
  const rule = PAGE_RULES[url.pathname] ?? DEFAULT_RULE;
  if (sender.frameId === undefined) {
    if (url.pathname !== '/popup.html') return false;
  } else if (typeof sender.frameId !== 'number') return false;
  else if (rule.frame === 'top' ? sender.frameId !== 0 : sender.frameId <= 0) return false;
  const hasTab = sender.tab !== undefined && sender.tab !== null;
  if (rule.tab === 'forbidden' && hasTab) return false;
  if (rule.tab === 'required' && !hasTab) return false;
  return true;
}

export interface MessageDeps {
  api: ChromeApi;
  db: TaggedDb;
  mru: Pick<MruTracker, 'order' | 'previousTab' | 'activations' | 'flush'>;
  /** Production supplies Web Locks; isolated router tests get an equivalent in-memory manager. */
  locks?: LockManager;
  now: () => number;
  archive?: ArchiveIndex;
  /** The extension version, written into exports. */
  appVersion?: string;
  /** `chrome-extension://<id>`; snapshots leave Tagged's own pages out. The router defaults it to the policy origin. */
  extensionOrigin?: string;
  /** The site rules (private pages, default tags, per-site Shelf). Required: a forgotten wire must not compile. */
  sites: SiteRegistry;
  /** Memory, low power and the offscreen battery document. The worker passes its own; tests get a default. */
  performance?: PerformanceRuntime;
}

/**
 * What a handler is given. `isPrivate`, `defaultTagsFor` and `leftPrivate` handling reach every
 * stash through `deps` itself (it is passed as the stash options), so a new stash path cannot
 * forget them.
 */
type FullDeps = Required<MessageDeps> & {
  isPrivate: (url: string) => boolean;
  defaultTagsFor: (url: string) => readonly string[];
};

const MAX_INPUT = 10_000;
const MAX_COMMAND_FILTER = 200;
const MAX_SUSPEND_TABS = 500;
const MAX_TAGS = 50;
const MAX_TAG_LENGTH = 200;
const isString = (v: unknown): v is string => typeof v === 'string';
const isPlainObject = (v: unknown): v is Record<string, unknown> => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
const isStringArray = (v: unknown, max: number, maxLength: number): v is string[] =>
  Array.isArray(v) && v.length <= max && v.every((s) => isString(s) && s.length <= maxLength);
const isTabId = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const isPlainEmptyObject = (v: unknown): boolean => isPlainObject(v) && Object.keys(v).length === 0;

function isHttpUrl(v: unknown): v is string {
  if (!isString(v) || v.length > 8192) return false;
  try {
    return ['http:', 'https:'].includes(new URL(v).protocol);
  } catch {
    return false;
  }
}

class BadRequest extends Error {}
class NotFound extends Error {}
class PrivateWindow extends Error {}

/** Whether the surface that asked (popover, popup, page) sits in a private window. */
async function inPrivateWindow(deps: FullDeps, ctx: HandlerContext | undefined) {
  const id = ctx?.popover?.tabId ?? ctx?.senderTabId;
  if (id !== undefined) {
    const tab = await deps.api.tabs.get(id).catch(() => undefined);
    return tab?.incognito === true;
  }
  if (ctx?.pathname !== '/popup.html') return false;
  const [active] = await deps.api.tabs.query({
    active: true,
    lastFocusedWindow: true,
    includePrivate: true,
  });
  return active?.incognito === true;
}

/** A URL open in private windows and in no normal one came from a private window. */
async function onlyOpenPrivately(deps: FullDeps, url: string) {
  const key = normalisedKey(url);
  const tabs = await deps.api.tabs.query({ includePrivate: true });
  const same = tabs.filter((t) => {
    const open = t.url || t.pendingUrl;
    return open !== undefined && isHttpUrl(open) && normalisedKey(open) === key;
  });
  return same.length > 0 && same.every((t) => t.incognito === true);
}

/** Refuses a write that would keep something from a private window. */
async function refusePrivate(deps: FullDeps, ctx: HandlerContext | undefined, url: string) {
  if ((await inPrivateWindow(deps, ctx)) || (await onlyOpenPrivately(deps, url))) {
    throw new PrivateWindow();
  }
}

/** Commands that save, tag or carry a page off the tab they act on. */
const SAVING_COMMANDS: ReadonlySet<string> = new Set([
  'stash-tab',
  'stash-window',
  'stash-group',
  'snooze-tab',
  'snooze-group',
  'mark-site-private',
  'add-site-rule',
]);

async function syncArchive(deps: FullDeps) {
  await deps.sites.ready();
  const [tags, pages, shelved] = await Promise.all([
    deps.db.tags.toArray(),
    deps.db.pages.toArray(),
    deps.db.shelfLog.toArray(),
  ]);
  const shelvedKeys = new Set(
    shelved.filter((e) => e.undoneAt === undefined).map((e) => normalisedKey(e.url))
  );
  // A page on a private site is never searchable (§7.16 rule 5). Existing archived pages of a site
  // that just became private are hidden here, not deleted: removing the rule brings them back.
  const visible = pages.filter((p) => !deps.isPrivate(p.url));
  const snoozedKeys = new Set((await sleepingKeys(deps.db)).keys());
  deps.archive.sync(resolveArchive(visible, tags, shelvedKeys, snoozedKeys));
  return { tags, pages: visible };
}

type HandlerContext = {
  pathname: string;
  senderTabId?: number;
  policyOrigin: string;
  shelfPages: readonly string[];
  popover?: { tabId: number; mode: PopoverMode };
};

interface ResolvedCommandTarget {
  /** Tab operated on by tab/group/copy commands. */
  targetTab?: Tab;
  /** Window targeted by `stash-window`. */
  windowId?: number;
  /** Tab id passed to `mru.previousTab` when toggling away from the current view. */
  previousOriginTabId?: number;
}

async function latestNonExtensionTab(
  deps: FullDeps,
  policyOrigin: string
): Promise<Tab | undefined> {
  const [tabs, order] = await Promise.all([deps.api.tabs.query({}), deps.mru.order()]);
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const isOwnExtensionPage = (t: Tab) => {
    const url = t.url || t.pendingUrl;
    return url !== undefined && originOf(url) === policyOrigin;
  };
  for (const id of order) {
    const tab = byId.get(id);
    if (tab && !isOwnExtensionPage(tab)) return tab;
  }
  return tabs
    .filter((t) => !isOwnExtensionPage(t))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0) || b.id - a.id)[0];
}

/**
 * Resolves the target tab, window, and MRU origin tab for each surface:
 *  - `popover`: bound to `ctx.popover.tabId` (the page hosting the capability iframe).
 *  - `popup`: bound to the active tab of the last-focused window (falling back to the latest
 *    non-extension MRU tab if the user opened the popup while viewing Tagged itself).
 *  - `full-tab` (`tagged.html`): `stash-window` targets `tagged.html`'s own window and
 *    `previous-tab` toggles away from `tagged.html`, while tab/group/copy commands target the
 *    most recent live non-extension MRU tab so they act on the user's web work instead of Tagged.
 */
async function resolveCommandTarget(
  deps: FullDeps,
  ctx?: HandlerContext
): Promise<ResolvedCommandTarget> {
  if (ctx?.popover) {
    const hostTab = await deps.api.tabs.get(ctx.popover.tabId).catch(() => undefined);
    return {
      targetTab: hostTab,
      windowId: hostTab?.windowId,
      previousOriginTabId: ctx.popover.tabId,
    };
  }
  const isOwnExtension = (tab: Tab | undefined) => {
    const url = tab?.url || tab?.pendingUrl;
    return (
      url !== undefined && ctx?.policyOrigin !== undefined && originOf(url) === ctx.policyOrigin
    );
  };

  if (ctx?.pathname === '/popup.html') {
    const [active] = await deps.api.tabs.query({
      active: true,
      lastFocusedWindow: true,
      includePrivate: true,
    });
    if (!active) return {};
    const targetTab = isOwnExtension(active)
      ? await latestNonExtensionTab(deps, ctx.policyOrigin)
      : active;
    return { targetTab, windowId: active.windowId, previousOriginTabId: active.id };
  }

  const senderTab =
    ctx?.senderTabId !== undefined
      ? await deps.api.tabs.get(ctx.senderTabId).catch(() => undefined)
      : undefined;
  const fallbackFocused = senderTab
    ? undefined
    : (
        await deps.api.tabs.query({
          active: true,
          lastFocusedWindow: true,
          includePrivate: true,
        })
      )[0];
  const windowId = senderTab?.windowId ?? fallbackFocused?.windowId;
  const previousOriginTabId = senderTab?.id ?? fallbackFocused?.id;
  const targetTab =
    senderTab && !isOwnExtension(senderTab)
      ? senderTab
      : ctx?.policyOrigin
        ? await latestNonExtensionTab(deps, ctx.policyOrigin)
        : fallbackFocused;
  return { targetTab, windowId, previousOriginTabId };
}

async function resolveActiveGroupContext(
  api: ChromeApi,
  tab: Tab | undefined
): Promise<ActiveGroupContext | undefined> {
  if (!tab || tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE) return undefined;
  try {
    const [group, windowTabs] = await Promise.all([
      api.tabGroups.get(tab.groupId),
      api.tabs.query({ windowId: tab.windowId, groupId: tab.groupId }),
    ]);
    return {
      id: group.id,
      title: group.title ?? '',
      color: group.color,
      tabCount: windowTabs.length,
      shared: group.shared === true,
    };
  } catch {
    return undefined;
  }
}

/**
 * Makes the host of `url` private (creating or updating its rule), then checks that THIS url is
 * private now: a narrower rule with `private: false` still wins, and the caller must say so
 * instead of reporting success.
 */
async function markHostPrivate(
  deps: FullDeps,
  url: string
): Promise<MessageMap['sites.markPrivate']['result'] | undefined> {
  await deps.sites.ready();
  const host = new URL(url).hostname.replace(/\.+$/, '');
  const existing = deps.sites.rules().find((r) => r.pattern === host);
  const saved = existing
    ? await deps.sites.update(existing.id, { ...existing, private: true })
    : await deps.sites.create({ pattern: host, private: true });
  if (!saved) return undefined;
  const result: MessageMap['sites.markPrivate']['result'] = {
    rule: saved.rule,
    created: !existing,
    synced: saved.synced,
  };
  if (!deps.sites.isPrivateUrl(url)) {
    const winner = deps.sites.resolve(url).sources.private;
    const rule = deps.sites.rules().find((r) => r.id === winner);
    // Not private and no rule to blame: the rule did not take effect. Never report success then.
    if (!rule) return undefined;
    result.stillPublicBy = { id: rule.id, pattern: rule.pattern };
  }
  return result;
}

const groupLabel = (title: string) => title.trim() || 'Untitled group';

async function runRestoreGroupCommand(
  deps: FullDeps,
  restoreGroupUuid: string,
  windowId: number | undefined
): Promise<MessageMap['commands.run']['result']> {
  await deps.sites.ready();
  const res = await restoreStashedGroup(deps.api, deps.db, restoreGroupUuid, {
    windowId,
    isPrivate: deps.isPrivate,
  });
  if (res.status === 'not-found') throw new NotFound();
  if (res.status === 'no-valid-pages') {
    return { summary: `No restorable http(s) pages in "${groupLabel(res.title)}"` };
  }
  const suffix = res.restoredCount === 1 ? '' : 's';
  return {
    summary: `Restored group "${groupLabel(res.title)}" (${res.restoredCount} tab${suffix})`,
    closeSurface: true,
  };
}

async function runStashGroupCommand(
  deps: FullDeps,
  tab: Tab | undefined
): Promise<MessageMap['commands.run']['result']> {
  if (!tab || tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE) {
    return { summary: 'Active tab is not in a tab group.' };
  }
  const result = await stashGroup(deps.api, deps.db, tab.groupId, deps);
  if (result.status === 'not-found') throw new NotFound();
  if (result.status === 'skipped-shared') {
    return { summary: `Left shared group "${groupLabel(result.title)}" open` };
  }
  if (result.status === 'empty') return { summary: summariseStash(result.stash) };
  const n = result.stash.stashed;
  const base = `Stashed group "${groupLabel(result.group.title)}" (${n} tab${n === 1 ? '' : 's'})`;
  const details = stashSummaryDetails(result.stash);
  return { summary: details.length > 0 ? `${base} · ${details.join(' · ')}` : base };
}

async function runCopyGroupMarkdownCommand(
  deps: FullDeps,
  tab: Tab | undefined
): Promise<MessageMap['commands.run']['result']> {
  if (!tab || tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE) {
    return { summary: 'Active tab is not in a tab group.' };
  }
  const groupTabs = await deps.api.tabs.query({
    windowId: tab.windowId,
    groupId: tab.groupId,
    includePrivate: tab.incognito === true,
  });
  const links = groupTabs
    .filter((t): t is Tab & { url: string } => isHttpUrl(t.url))
    .map((t) => ({ title: t.title, url: t.url }));
  if (links.length === 0) return { summary: 'No http(s) tabs in this group to copy.' };
  return {
    summary: links.length === 1 ? 'Copied Markdown link' : `Copied ${links.length} Markdown links`,
    clipboardText: formatMarkdownLinks(links),
  };
}

async function runOpenTaggedTabCommand(
  deps: FullDeps,
  origin: string | undefined,
  hash = ''
): Promise<MessageMap['commands.run']['result']> {
  const tabs = await deps.api.tabs.query({});
  const existing = origin
    ? tabs.find((t) => {
        const candidateUrl = t.url || t.pendingUrl;
        if (!candidateUrl || originOf(candidateUrl) !== origin) return false;
        try {
          return new URL(candidateUrl).pathname === '/tagged.html';
        } catch {
          return false;
        }
      })
    : undefined;
  if (existing) {
    // A hash-only navigation: the page reacts to `hashchange` without reloading.
    if (hash) await deps.api.tabs.update(existing.id, { url: `${origin}/tagged.html${hash}` });
    await focusTab(deps.api, existing.id);
    return { summary: 'Focused Tagged tab', closeSurface: true };
  }
  if (!origin) throw new BadRequest();
  await deps.api.tabs.create({ url: `${origin}/tagged.html${hash}`, active: true });
  return { summary: 'Opened Tagged tab', closeSurface: true };
}

/** Carries Shelf's first-seen time across the id swap a discard causes (see `tabs.suspend`). */
const rekeyShelf =
  (deps: FullDeps) =>
  (oldId: number, newId: number): Promise<void> =>
    deps.locks.request(STASH_LOCK, () => moveFirstSeen(deps.api, oldId, newId));

/**
 * "Suspend this tab". Chrome never lets us unload the page the user is looking at, so when the
 * palette sits over the target (the popover or popup on the active tab) it first switches to the
 * previous tab, as closing a tab would, then suspends the one left behind. From the full tab the
 * target is already the tab the user came from.
 */
async function runSuspendThisTab(
  deps: FullDeps,
  resolved: ResolvedCommandTarget
): Promise<MessageMap['commands.run']['result']> {
  const target = resolved.targetTab;
  if (!target) return { summary: 'No tab to suspend.' };
  let switched = false;
  if (target.active && resolved.previousOriginTabId === target.id) {
    const previous = await deps.mru.previousTab(target.id);
    if (!previous) return { summary: 'This is your only tab, so it cannot be suspended.' };
    await focusTab(deps.api, previous.id);
    switched = true;
  }
  const result = await suspendTabs(deps.api, [target.id], { onReplaced: rekeyShelf(deps) });
  return { summary: summariseSuspend(result), ...(switched ? { closeSurface: true } : {}) };
}

/**
 * "Suspend other tabs in window": every tab in the window except the one the user is on, pinned
 * tabs and pages Chrome cannot discard. Audible and already-suspended tabs are skipped and counted.
 */
async function runSuspendOthers(
  deps: FullDeps,
  resolved: ResolvedCommandTarget
): Promise<MessageMap['commands.run']['result']> {
  if (resolved.windowId === undefined) return { summary: 'No active window.' };
  const inWindow = await deps.api.tabs.query({
    windowId: resolved.windowId,
    includePrivate: resolved.targetTab?.incognito === true,
  });
  const keep = new Set([resolved.targetTab?.id, resolved.previousOriginTabId]);
  const ids = inWindow
    .filter((t) => !keep.has(t.id) && !t.pinned && isHttpUrl(t.url || t.pendingUrl))
    .map((t) => t.id);
  if (ids.length === 0) return { summary: 'No other tabs to suspend.' };
  const result = await suspendTabs(deps.api, ids, { onReplaced: rekeyShelf(deps) });
  return { summary: summariseSuspend(result) };
}

/** The tabs a bulk command must never close: where the palette (or the full tab) is running. */
function protectedTabIds(resolved: ResolvedCommandTarget, ctx?: HandlerContext): Set<number> {
  const ids = [resolved.previousOriginTabId, ctx?.senderTabId, ctx?.popover?.tabId];
  return new Set(ids.filter((id): id is number => id !== undefined));
}

function snapshotDeps(deps: FullDeps) {
  return {
    api: deps.api,
    db: deps.db,
    locks: deps.locks,
    now: deps.now,
    extensionOrigin: deps.extensionOrigin,
    isPrivate: deps.isPrivate,
    ready: () => deps.sites.ready(),
  };
}

/** The bulk tab commands and the snapshot commands (M2-3). Undefined for any other command. */
async function runBulkOrSnapshotCommand(
  id: PaletteCommandId,
  deps: FullDeps,
  resolved: ResolvedCommandTarget,
  ctx: HandlerContext | undefined,
  confirm: string | undefined
): Promise<MessageMap['commands.run']['result'] | undefined> {
  const closeAction = BULK_CLOSE_COMMANDS[id as keyof typeof BULK_CLOSE_COMMANDS];
  const bulk = snapshotDeps(deps);
  if (closeAction !== undefined || id === 'sort-by-site' || id === 'move-site-window') {
    const host = resolved.targetTab;
    if (!host) return { summary: 'No tab to act on.' };
    if (host.incognito === true) {
      return { summary: 'Bulk tab actions are not available in private windows.' };
    }
    if (closeAction?.startsWith('close-site') || id === 'move-site-window') {
      if (siteOf(host.url || host.pendingUrl) === undefined) {
        return { summary: 'This page has no site to act on.' };
      }
    }
    if (closeAction !== undefined) {
      return runBulkClose(bulk, closeAction, host, protectedTabIds(resolved, ctx), confirm);
    }
    return id === 'sort-by-site' ? runSort(bulk, host.windowId) : runMoveSite(bulk, host);
  }
  switch (id) {
    case 'undo-bulk-close':
      return runBulkUndoLast(bulk);
    case 'snapshot-now':
      return { summary: await runSnapshotNow(bulk) };
    case 'open-snapshots':
      return runOpenTaggedTabCommand(deps, ctx?.policyOrigin, '#snapshots');
    case 'restore-last-snapshot': {
      const r = await runRestoreLast(bulk, confirm);
      return r.status === 'confirm'
        ? { summary: r.summary, confirm: { token: r.token, prompt: r.summary } }
        : { summary: r.summary };
    }
    default:
      return undefined;
  }
}

const GROUP_UNDO_PREFIX = 'group:';

const arrangeDeps = (deps: FullDeps) => ({
  api: deps.api,
  db: deps.db,
  locks: deps.locks,
  now: deps.now,
  sites: deps.sites,
});

function parseSnoozeId(raw: unknown): string {
  if (
    !isPlainObject(raw) ||
    Object.keys(raw).length !== 1 ||
    !isString(raw.id) ||
    raw.id.length === 0 ||
    raw.id.length > 100
  ) {
    throw new BadRequest();
  }
  return raw.id;
}

function summariseSnooze(r: SnoozeResult): string {
  switch (r.status) {
    case 'snoozed': {
      const when = new Date(r.wakeAt).toLocaleString(undefined, {
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
      });
      return r.group
        ? `Snoozed group "${r.group.trim() || 'Untitled group'}" (${r.tabs} ${r.tabs === 1 ? 'tab' : 'tabs'}) until ${when}`
        : `Snoozed ${r.tabs} ${r.tabs === 1 ? 'tab' : 'tabs'} until ${when}`;
    }
    case 'refused':
      return r.error;
    case 'failed':
      return `Could not snooze: ${r.error}`;
  }
}

const snoozeReply = (result: SnoozeResult) => ({ summary: summariseSnooze(result), result });

async function runStaticCommand(
  id: PaletteCommandId,
  deps: FullDeps,
  resolved: ResolvedCommandTarget,
  ctx?: HandlerContext,
  confirm?: string
): Promise<MessageMap['commands.run']['result']> {
  const bulk = await runBulkOrSnapshotCommand(id, deps, resolved, ctx, confirm);
  if (bulk) return bulk;
  switch (id) {
    case 'stash-tab': {
      if (!resolved.targetTab) return { summary: 'No active tab to stash.' };
      const result = await stashTabs(deps.api, deps.db, [resolved.targetTab], deps);
      return { summary: summariseStash(result) };
    }
    case 'stash-window': {
      if (resolved.windowId === undefined) return { summary: 'No active window to stash.' };
      const result = await stashWindow(deps.api, deps.db, resolved.windowId, deps);
      return { summary: summariseStash(result) };
    }
    case 'stash-group':
      return runStashGroupCommand(deps, resolved.targetTab);
    case 'group-by-tag':
    case 'group-by-site': {
      if (resolved.windowId === undefined) return { summary: 'No window to group.' };
      const by = id === 'group-by-tag' ? 'tag' : 'site';
      const r = await groupUngroupedTabs(arrangeDeps(deps), resolved.windowId, by);
      return {
        summary: summariseGrouping(r, by),
        ...(r.status === 'grouped' ? { undo: { id: `${GROUP_UNDO_PREFIX}${r.undoId}` } } : {}),
      };
    }
    case 'snooze-tab':
    case 'snooze-group':
      // The palette asks for a time first (`snooze.presets`, then `snooze.create`).
      return { summary: 'Choose when it should come back.' };
    case 'previous-tab': {
      if (resolved.previousOriginTabId === undefined) {
        return { summary: 'No previous tab to switch to.' };
      }
      const jumped = await jumpToPreviousTab(deps.api, deps.mru, resolved.previousOriginTabId);
      if (jumped.status === 'no-previous-tab') {
        return { summary: 'No previous tab to switch to.' };
      }
      return { summary: 'Switched to previous tab', closeSurface: true };
    }
    case 'suspend-tab':
      return runSuspendThisTab(deps, resolved);
    case 'suspend-others':
      return runSuspendOthers(deps, resolved);
    case 'copy-url': {
      const url = resolved.targetTab?.url;
      if (!url?.trim()) return { summary: 'No URL to copy.' };
      return { summary: 'Copied URL', clipboardText: url };
    }
    case 'copy-markdown': {
      const tab = resolved.targetTab;
      if (!tab?.url?.trim()) return { summary: 'No URL to copy.' };
      return {
        summary: 'Copied Markdown link',
        clipboardText: formatMarkdownLink({ title: tab.title, url: tab.url }),
      };
    }
    case 'copy-group-markdown':
      return runCopyGroupMarkdownCommand(deps, resolved.targetTab);
    case 'open-tagged-tab':
      return runOpenTaggedTabCommand(deps, ctx?.policyOrigin);
    case 'open-shelf':
      return runOpenTaggedTabCommand(deps, ctx?.policyOrigin, '#shelf');
    case 'open-performance':
      return runOpenTaggedTabCommand(deps, ctx?.policyOrigin, '#performance');
    case 'low-power':
      return { summary: (await deps.performance.toggleManual()).summary };
    case 'add-site-rule': {
      const site = siteOf(resolved.targetTab?.url || resolved.targetTab?.pendingUrl);
      if (site === undefined) return { summary: 'This page has no site to add a rule for.' };
      return runOpenTaggedTabCommand(
        deps,
        ctx?.policyOrigin,
        `#sites?add=${encodeURIComponent(site)}`
      );
    }
    case 'mark-site-private': {
      const url = resolved.targetTab?.url || resolved.targetTab?.pendingUrl;
      const site = siteOf(url);
      if (site === undefined || !isHttpUrl(url)) {
        return { summary: 'This page has no site to mark private.' };
      }
      const saved = await markHostPrivate(deps, url);
      if (!saved) return { summary: 'Could not mark this site private. Nothing was changed.' };
      if (saved.stillPublicBy) {
        return {
          summary: `${site} still is NOT private for this page: the rule "${saved.stillPublicBy.pattern}" says it is public and is more specific. Edit that rule in Sites.`,
        };
      }
      return {
        summary: `${site} is now private: Tagged will not save, search, stash or snapshot it. Pages already saved from it are hidden, not deleted.`,
      };
    }
    case 'shelf-now': {
      const result = await runShelfSweep(deps);
      return { summary: summariseSweep(result) };
    }
    case 'undo-shelf': {
      const result = await undoShelf(deps.api, deps.db, { last: true }, { ...deps, active: true });
      return { summary: summariseUndo(result) };
    }
    default:
      throw new BadRequest();
  }
}

export function summariseUndo(r: UndoResult): string {
  switch (r.status) {
    case 'undone': {
      if (r.group) {
        const n = r.group.tabs + r.group.alreadyOpen;
        const open = r.group.alreadyOpen ? ` (${r.group.alreadyOpen} already open)` : '';
        const kept = r.bookmark === 'removed' ? '' : ' · some bookmarks were left in place';
        return `Restored group "${r.title.trim() || 'Untitled group'}": ${n} ${n === 1 ? 'tab' : 'tabs'}${open}${kept}`;
      }
      const kept =
        r.bookmark === 'removed'
          ? ''
          : ` · its bookmark was left in place (${
              { missing: 'already gone', moved: 'moved', changed: 'changed', shared: 'still used' }[
                r.bookmark
              ]
            })`;
      return `Restored "${r.title}"${kept}`;
    }
    case 'already-undone':
      return 'Already restored.';
    case 'not-found':
      return 'Nothing to undo: Shelf has not closed any tab recently.';
    case 'failed':
      return `Could not restore: ${r.error}`;
  }
}

/**
 * Shelf's own API (`shelf.*`) belongs to the pages on the policy's `shelfPages` allowlist (the full
 * tab; plus the e2e harness in an e2e build). The toolbar popup and the in-page popover are not on
 * it. The palette COMMANDS `shelf-now` and `undo-shelf` (`commands.run`) stay available from the
 * popup and popover by design: they are palette entries, not the Shelf API.
 */
function noTwinsView(state: NoTwinsState | undefined) {
  return {
    installed: state?.installed ?? false,
    dedupeEnabled: state?.dedupeEnabled ?? false,
    ...(state?.version === undefined ? {} : { version: state.version }),
  };
}

function requireShelfPage(ctx: HandlerContext | undefined): void {
  if (!ctx || !ctx.shelfPages.includes(ctx.pathname)) throw new BadRequest();
}

type Handlers = {
  [K in MessageOp]: (
    args: unknown,
    deps: FullDeps,
    ctx?: HandlerContext
  ) => Promise<MessageMap[K]['result']>;
};

function parseTarget(raw: unknown): ResultTarget {
  if (!raw || typeof raw !== 'object') throw new BadRequest();
  const target = raw as Partial<ResultTarget>;
  if (target.kind === 'tab' && isTabId((target as { tabId?: unknown }).tabId)) {
    return { kind: 'tab', tabId: (target as { tabId: number }).tabId };
  }
  const key = (target as { key?: unknown }).key;
  if (target.kind === 'archive' && isString(key) && key.length > 0 && key.length <= 8192) {
    return { kind: 'archive', key };
  }
  throw new BadRequest();
}

/**
 * The palette's query, shared by `palette.query` and the omnibox: parse, then rank open tabs
 * (MRU order) ahead of the archive. One ranker for every search surface.
 */
export async function runPaletteQuery(deps: FullDeps, input: string, chips?: readonly string[]) {
  await deps.sites.ready();
  const [{ tags }, tabs, mruOrder, warnings] = await Promise.all([
    syncArchive(deps),
    deps.api.tabs.query({}),
    deps.mru.order(),
    shelfWarnings(deps),
  ]);
  const dups = await flaggedDuplicateIds(deps.api, tabs);
  const flagged = await flaggedTabIds(deps.api, tabs);
  const query = parse(input, {
    committedChips: chips ? [...chips] : undefined,
    knownTags: new Set(tags.map((t) => t.key)),
  });
  const results = rank({
    query,
    openTabs: tabs
      .filter((t) => !deps.isPrivate(t.url || t.pendingUrl || ''))
      .map((t) => ({
        id: t.id,
        windowId: t.windowId,
        index: t.index,
        url: t.url ?? '',
        title: t.title ?? '',
        pinned: t.pinned,
        suspended: t.discarded === true || t.status === 'unloaded',
        lastAccessed: t.lastAccessed,
        favIconUrl: t.favIconUrl,
        ...(warnings.has(t.id) ? { shelvesAt: warnings.get(t.id) } : {}),
        ...(dups.has(t.id) ? { duplicate: true } : {}),
        ...(flagged.has(t.id) ? { flagged: true } : {}),
      })),
    mruOrder,
    archive: deps.archive,
    now: deps.now(),
    limitPerGroup: 50,
  });
  return { tags, tabs, query, results };
}

function parseSnapshotId(raw: unknown): string {
  if (
    !isPlainObject(raw) ||
    Object.keys(raw).length !== 1 ||
    !isString(raw.id) ||
    raw.id.trim().length === 0 ||
    raw.id.length > 100
  ) {
    throw new BadRequest();
  }
  return raw.id;
}

const lastAdopt = new WeakMap<TaggedDb, AdoptResult>();

const handlers: Handlers = {
  async 'palette.query'(raw, deps, ctx) {
    const args = raw as Partial<MessageMap['palette.query']['args']> | null;
    if (!args || !isString(args.input) || args.input.length > MAX_INPUT) throw new BadRequest();
    if (args.chips !== undefined && !isStringArray(args.chips, 20, 200)) throw new BadRequest();
    const { tags, tabs, query, results } = await runPaletteQuery(deps, args.input, args.chips);
    const tagColors = Object.fromEntries(tags.map((tag) => [tag.name, tag.color]));
    const now = deps.now();
    if (!ctx?.popover) return { query, results, tagColors, now };
    const hostTab = tabs.find((t) => t.id === ctx.popover?.tabId);
    const popoverContext: PopoverContext =
      hostTab && isHttpUrl(hostTab.url) && !deps.isPrivate(hostTab.url)
        ? {
            mode: ctx.popover.mode,
            tabId: ctx.popover.tabId,
            target: {
              key: `tab:${hostTab.id}`,
              url: hostTab.url,
              title: hostTab.title || hostTab.url,
              tagNames: deps.archive.get(normalisedKey(hostTab.url))?.input.tagNames ?? [],
            },
          }
        : {
            mode: ctx.popover.mode,
            tabId: ctx.popover.tabId,
            ...((await inPrivateWindow(deps, ctx)) ? { refusal: PRIVATE_WINDOW_MESSAGE } : {}),
          };
    return { query, results, tagColors, popoverContext, now };
  },

  async 'results.open'(raw, deps) {
    const args = raw as { target?: unknown; newTab?: unknown } | null;
    if (!args || (args.newTab !== undefined && typeof args.newTab !== 'boolean')) {
      throw new BadRequest();
    }
    const target = parseTarget(args.target);
    if (target.kind === 'tab') {
      let tab: Tab;
      try {
        tab = await deps.api.tabs.get(target.tabId);
      } catch {
        throw new NotFound();
      }
      // Never listed, so never asked for by a surface of ours.
      if (tab.incognito) throw new NotFound();
      if (args.newTab) {
        if (!isHttpUrl(tab.url)) throw new BadRequest();
        const opened = await deps.api.tabs.create({ url: tab.url, active: true });
        return { tabId: opened.id, url: tab.url, kind: 'tab' };
      }
      await focusTab(deps.api, tab.id);
      return { tabId: tab.id, url: tab.url ?? '', kind: 'tab' };
    }
    // The client sends an opaque archive key. Only the worker may resolve it to a URL. It is a
    // retrieval only when the page is not already open (see open.ts).
    const opened = await openArchivePage(deps, target.key);
    if (opened.status === 'not-found') throw new NotFound();
    if (opened.status === 'unsupported') throw new BadRequest();
    return {
      tabId: opened.tabId,
      url: opened.url,
      kind: opened.status === 'jumped' ? 'tab' : 'archive',
    };
  },

  async 'stash.tabs'(raw, deps) {
    const args = raw as { tabIds?: unknown } | null;
    if (
      !Array.isArray(args?.tabIds) ||
      args.tabIds.length === 0 ||
      args.tabIds.length > 100 ||
      !args.tabIds.every(isTabId) ||
      new Set(args.tabIds).size !== args.tabIds.length
    ) {
      throw new BadRequest();
    }
    const settled = await Promise.allSettled(args.tabIds.map((id) => deps.api.tabs.get(id)));
    const tabs: Tab[] = [];
    let missingBeforeLock = 0;
    for (const entry of settled) {
      if (entry.status === 'fulfilled') tabs.push(entry.value);
      else missingBeforeLock += 1;
    }
    if (tabs.some((t) => t.incognito)) return { summary: PRIVATE_WINDOW_MESSAGE, stashed: 0 };
    const result = await stashTabs(deps.api, deps.db, tabs, deps);
    const combined = { ...result, alreadyClosed: result.alreadyClosed + missingBeforeLock };
    return { summary: summariseStash(combined), stashed: combined.stashed };
  },

  async 'popover.close'(_raw, _deps) {
    // Replaced below: this operation alone needs the authorized sender's tab id.
    throw new BadRequest();
  },

  async 'tags.tagPage'(raw, deps, ctx) {
    const args = raw as Partial<MessageMap['tags.tagPage']['args']> | null;
    if (!isHttpUrl(args?.url)) throw new BadRequest();
    // A private page is never indexed (§7.16 rule 5): tagging it would create its record.
    if (deps.isPrivate(args.url)) throw new BadRequest();
    if (args.title !== undefined && (!isString(args.title) || args.title.length > 2000)) {
      throw new BadRequest();
    }
    if (!isStringArray(args.tags, MAX_TAGS, MAX_TAG_LENGTH) || args.tags.length === 0) {
      throw new BadRequest();
    }
    await refusePrivate(deps, ctx, args.url);
    try {
      const page = await tagPage(deps.db, { url: args.url, title: args.title }, args.tags, deps);
      // `#tags` in titles (a no-op unless that setting is on). A failure here must not undo the tagging.
      await syncTitlesForPages(deps, [page.key]).catch(() => undefined);
      const tags = await deps.db.tags.bulkGet(page.tagIds);
      return { key: page.key, tags: tags.flatMap((t) => (t ? [t.name] : [])) };
    } catch (e) {
      if (e instanceof Error && e.name === 'InvalidTagNameError') throw new BadRequest();
      throw e;
    }
  },

  async 'tags.suggest'(raw, deps) {
    const args = raw as Partial<MessageMap['tags.suggest']['args']> | null;
    if (!isString(args?.prefix) || args.prefix.length > MAX_TAG_LENGTH) throw new BadRequest();
    const limit = args.limit ?? 8;
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new BadRequest();
    const found = await suggestTags(deps.db, args.prefix, limit);
    return found.map(({ tag, count }) => ({ name: tag.name, color: tag.color, count }));
  },

  async 'tags.suggestForPage'(raw, deps) {
    const args = raw as Partial<MessageMap['tags.suggestForPage']['args']> | null;
    if (!isPlainObject(args) || !isHttpUrl(args.url)) throw new BadRequest();
    const limit = args.limit ?? 5;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new BadRequest();
    // Never for a private page. Where a site rule gives default tags they replace the heuristic.
    if (deps.isPrivate(args.url)) return [];
    if (deps.defaultTagsFor(args.url).length > 0) return [];
    if (!(await readSection(deps.api, 'tags')).domainSuggestions) return [];
    const own = await deps.db.pages.get(normalisedKey(args.url));
    const found = await suggestTagsForUrl(deps.db, args.url, own?.tagIds ?? [], limit);
    return found.map(({ tag, count, scope }) => ({
      name: tag.name,
      color: tag.color,
      count,
      scope,
    }));
  },

  async 'sites.list'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    await deps.sites.ready();
    const rules = await Promise.all(
      deps.sites.rules().map(async (r) => ({ ...r, description: await deps.sites.getNote(r.id) }))
    );
    return {
      rules,
      localOnly: [...deps.sites.localOnly()],
      syncOk: deps.sites.syncOk(),
      invalid: deps.sites.invalid(),
    };
  },

  async 'sites.save'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      !Object.hasOwn(raw, 'rule') ||
      (raw.id !== undefined && (!isString(raw.id) || raw.id.length === 0 || raw.id.length > 100)) ||
      (raw.description !== undefined &&
        (!isString(raw.description) || raw.description.length > MAX_DESCRIPTION)) ||
      Object.keys(raw).some((k) => k !== 'id' && k !== 'rule' && k !== 'description')
    ) {
      throw new BadRequest();
    }
    await deps.sites.ready();
    let saved: ({ rule: SiteRule } & { synced: boolean; error?: string }) | undefined;
    try {
      saved = await (raw.id === undefined
        ? deps.sites.create(raw.rule)
        : deps.sites.update(raw.id, raw.rule));
    } catch (e) {
      if (e instanceof InvalidSiteRuleError || e instanceof SitePatternError) {
        throw new BadRequest();
      }
      throw e;
    }
    if (!saved) throw new BadRequest();
    if (raw.description !== undefined) await deps.sites.setNote(saved.rule.id, raw.description);
    return {
      rule: saved.rule,
      synced: saved.synced,
      ...(saved.error === undefined ? {} : { error: saved.error }),
    };
  },

  async 'sites.delete'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      !isString(raw.id) ||
      raw.id.length > 100 ||
      Object.keys(raw).length !== 1
    ) {
      throw new BadRequest();
    }
    await deps.sites.ready();
    return { deleted: await deps.sites.remove(raw.id) };
  },

  async 'sites.resolve'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || !isHttpUrl(raw.url) || Object.keys(raw).length !== 1) {
      throw new BadRequest();
    }
    await deps.sites.ready();
    const { settings } = await readDuplicateSettings(deps.api);
    const r = deps.sites.resolve(raw.url, { duplicates: settings });
    return {
      fields: r.fields,
      sources: r.sources,
      matched: r.matched.map((m) => ({
        id: m.id,
        pattern: m.pattern,
        ...(m.name === undefined ? {} : { name: m.name }),
      })),
      private: deps.sites.isPrivateUrl(raw.url),
    };
  },

  async 'sites.matchCount'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      !isString(raw.pattern) ||
      raw.pattern.length > MAX_PATTERN_LENGTH ||
      Object.keys(raw).length !== 1
    ) {
      throw new BadRequest();
    }
    const check = validateSitePattern(raw.pattern);
    if (!check.ok) return { ok: false, error: check.error, count: 0 };
    const matcher = compileSitePattern(raw.pattern);
    const tabs = await deps.api.tabs.query({});
    return {
      ok: true,
      count: tabs.filter((t) => t.url !== undefined && matcher.test(t.url)).length,
    };
  },

  async 'sites.markPrivate'(raw, deps, ctx) {
    // Allowed from the palette: it can only ADD privacy for the host of a real http(s) URL.
    if (!isPlainObject(raw) || !isHttpUrl(raw.url) || Object.keys(raw).length !== 1) {
      throw new BadRequest();
    }
    // The rule would keep the host's name.
    await refusePrivate(deps, ctx, raw.url);
    const saved = await markHostPrivate(deps, raw.url);
    if (!saved) throw new BadRequest();
    return saved;
  },

  async 'duplicates.get'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    const [{ settings }, state] = await Promise.all([
      readDuplicateSettings(deps.api),
      readNoTwinsState(deps.api),
    ]);
    return { settings, noTwins: noTwinsView(state) };
  },

  async 'duplicates.set'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || !Object.hasOwn(raw, 'patch') || Object.keys(raw).length !== 1) {
      throw new BadRequest();
    }
    let patch: Partial<DuplicateSettings>;
    try {
      patch = validateDuplicatePatch(raw.patch);
    } catch (e) {
      if (e instanceof InvalidSettingsError) throw new BadRequest();
      throw e;
    }
    const settings = await deps.locks.request('tagged-settings', () =>
      updateDuplicateSettings(deps.api, patch)
    );
    return { settings };
  },

  async 'duplicates.refresh'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return { noTwins: noTwinsView(await refreshNoTwins(deps.api, deps.now)) };
  },

  async 'tags.defaultsForPage'(raw, deps) {
    const args = raw as { url?: unknown } | null;
    if (!isPlainObject(args) || Object.keys(args).length !== 1 || !isHttpUrl(args.url)) {
      throw new BadRequest();
    }
    if (deps.isPrivate(args.url)) return { tags: [] };
    return { tags: [...deps.defaultTagsFor(args.url)] };
  },

  async 'tabs.suspend'(raw, deps) {
    if (
      !isPlainObject(raw) ||
      !Array.isArray(raw.tabIds) ||
      raw.tabIds.length === 0 ||
      raw.tabIds.length > MAX_SUSPEND_TABS ||
      !raw.tabIds.every(isTabId) ||
      new Set(raw.tabIds).size !== raw.tabIds.length ||
      (raw.forceAudible !== undefined && typeof raw.forceAudible !== 'boolean') ||
      Object.keys(raw).some((k) => k !== 'tabIds' && k !== 'forceAudible')
    ) {
      throw new BadRequest();
    }
    const result = await suspendTabs(deps.api, raw.tabIds as number[], {
      forceAudible: raw.forceAudible === true,
      // Carry Shelf's first-seen time to the replacement tab before answering (the Shelf listener
      // does the same when Chrome's onReplaced arrives; the move is idempotent).
      onReplaced: (oldId, newId) =>
        deps.locks.request(STASH_LOCK, () => moveFirstSeen(deps.api, oldId, newId)),
    });
    return {
      summary: summariseSuspend(result),
      suspended: result.suspended.length,
      skipped: result.skipped,
    };
  },

  async 'commands.list'(raw, deps, ctx) {
    if (
      !isPlainObject(raw) ||
      !Object.hasOwn(raw, 'filter') ||
      !isString(raw.filter) ||
      raw.filter.length > MAX_COMMAND_FILTER
    ) {
      throw new BadRequest();
    }
    const [{ targetTab }, stashedGroups] = await Promise.all([
      resolveCommandTarget(deps, ctx),
      deps.db.stashedGroups
        .orderBy('stashedAt')
        .reverse()
        .limit(MAX_RESTORE_GROUPS_IN_PALETTE)
        .toArray(),
    ]);
    const activeGroup = await resolveActiveGroupContext(deps.api, targetTab);
    // The bulk tab commands act on the tab the palette was opened over; a private window has none.
    const hostTab =
      targetTab && targetTab.incognito !== true
        ? { site: siteOf(targetTab.url || targetTab.pendingUrl) }
        : undefined;
    return { commands: listCommands({ activeGroup, hostTab, stashedGroups }, raw.filter) };
  },

  async 'commands.run'(raw, deps, ctx) {
    if (!isPlainObject(raw) || !Object.hasOwn(raw, 'id') || !isValidCommandId(raw.id)) {
      throw new BadRequest();
    }
    if (
      raw.confirm !== undefined &&
      (!isString(raw.confirm) || raw.confirm.length === 0 || raw.confirm.length > 200)
    ) {
      throw new BadRequest();
    }
    const resolved = await resolveCommandTarget(deps, ctx);
    if (
      SAVING_COMMANDS.has(raw.id) &&
      (resolved.targetTab?.incognito || (await inPrivateWindow(deps, ctx)))
    ) {
      return { summary: PRIVATE_WINDOW_MESSAGE };
    }
    const restoreGroupUuid = parseRestoreGroupId(raw.id);
    if (restoreGroupUuid !== null) {
      return runRestoreGroupCommand(deps, restoreGroupUuid, resolved.windowId);
    }
    return runStaticCommand(raw.id, deps, resolved, ctx, raw.confirm);
  },

  async 'snooze.presets'(raw, deps) {
    if (!isPlainObject(raw) || Object.keys(raw).some((k) => k !== 'locale')) throw new BadRequest();
    const locale = raw.locale;
    if (locale !== undefined && (!isString(locale) || locale.length === 0 || locale.length > 35)) {
      throw new BadRequest();
    }
    let presets: SnoozePreset[];
    try {
      presets = snoozePresets(deps.now(), locale);
    } catch {
      presets = snoozePresets(deps.now()); // an unknown locale tag: the default one
    }
    return { presets, badge: await takeBackBadge(deps.db) };
  },

  async 'snooze.create'(raw, deps, ctx) {
    if (!isPlainObject(raw) || !Object.hasOwn(raw, 'wakeAt')) throw new BadRequest();
    if (Object.keys(raw).some((k) => !['tabIds', 'scope', 'wakeAt'].includes(k)))
      throw new BadRequest();
    const { tabIds, scope, wakeAt } = raw;
    if (typeof wakeAt !== 'number' || !validWakeAt(wakeAt, deps.now())) throw new BadRequest();
    if ((tabIds === undefined) === (scope === undefined)) throw new BadRequest();
    let request: SnoozeRequest;
    if (tabIds !== undefined) {
      if (
        !Array.isArray(tabIds) ||
        tabIds.length === 0 ||
        tabIds.length > 200 ||
        !tabIds.every(isTabId)
      ) {
        throw new BadRequest();
      }
      const named = await Promise.all(
        (tabIds as number[]).map((id) => deps.api.tabs.get(id).catch(() => undefined))
      );
      if (named.some((t) => t?.incognito)) {
        return snoozeReply({ status: 'refused', error: PRIVATE_WINDOW_MESSAGE });
      }
      request = { tabIds, wakeAt };
    } else {
      if (scope !== 'tab' && scope !== 'group') throw new BadRequest();
      const resolved = await resolveCommandTarget(deps, ctx);
      const tab = resolved.targetTab;
      if (!tab) return snoozeReply({ status: 'refused', error: 'No tab to snooze.' });
      if (tab.incognito) {
        return snoozeReply({ status: 'refused', error: PRIVATE_WINDOW_MESSAGE });
      }
      if (scope === 'tab') request = { tabIds: [tab.id], wakeAt };
      else if (tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE) {
        return snoozeReply({ status: 'refused', error: 'This tab is not in a tab group.' });
      } else request = { groupId: tab.groupId, wakeAt };
    }
    return snoozeReply(await createSnooze(deps, request));
  },

  async 'snooze.list'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    const rows = await listSnoozes(deps.db);
    return {
      snoozes: rows.map((r) => ({
        id: r.id,
        wakeAt: r.wakeAt,
        createdAt: r.createdAt,
        ...(r.group ? { group: r.group } : {}),
        ...(r.status === 'failed' ? { failed: true } : {}),
        items: r.items.map((i) => ({ url: i.url, title: i.title })),
      })),
    };
  },

  async 'snooze.cancel'(raw, deps, ctx) {
    requireShelfPage(ctx);
    const id = parseSnoozeId(raw);
    if ((await cancelSnooze(deps, id)) === 'not-found') throw new NotFound();
    return { summary: 'Snooze cancelled. The page stays saved in Tagged.' };
  },

  async 'snooze.wakeNow'(raw, deps, ctx) {
    requireShelfPage(ctx);
    const id = parseSnoozeId(raw);
    const row = await deps.db.snoozes.get(id);
    if (!row || !['sleeping', 'waking', 'failed'].includes(row.status)) throw new NotFound();
    const r = await wakeDueSnoozes(deps, { ids: [id] });
    return {
      summary:
        r.woken === 0
          ? 'Could not wake it just now. It will be tried again.'
          : `Woke ${r.reopened} ${r.reopened === 1 ? 'tab' : 'tabs'}`,
      reopened: r.reopened,
    };
  },

  async 'groups.settings.get'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return { settings: (await readGroupSettings(deps.api)).settings };
  },

  async 'groups.settings.set'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || !Object.hasOwn(raw, 'patch') || Object.keys(raw).length !== 1) {
      throw new BadRequest();
    }
    let patch: Partial<GroupSettings>;
    try {
      patch = validateGroupPatch(raw.patch);
    } catch (e) {
      if (e instanceof InvalidSettingsError) throw new BadRequest();
      throw e;
    }
    const settings = await deps.locks.request('tagged-settings', () =>
      updateGroupSettings(deps.api, patch)
    );
    return { settings };
  },

  async 'tabs.bulkUndo'(raw, deps) {
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).length !== 1 ||
      !isString(raw.id) ||
      raw.id.length === 0 ||
      raw.id.length > 100
    ) {
      throw new BadRequest();
    }
    if (raw.id.startsWith(GROUP_UNDO_PREFIX)) {
      const r = await undoGrouping(arrangeDeps(deps), raw.id.slice(GROUP_UNDO_PREFIX.length));
      return r.status === 'expired'
        ? {
            summary:
              'Undo is no longer available (it lasts one hour, and ends when the browser restarts).',
            restored: 0,
          }
        : {
            summary: `Ungrouped ${r.ungrouped} ${r.ungrouped === 1 ? 'tab' : 'tabs'}`,
            restored: r.ungrouped,
          };
    }
    return runBulkUndo(snapshotDeps(deps), raw.id);
  },

  async 'snapshots.list'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return listSnapshotSummaries(deps.api, deps.db);
  },

  async 'snapshots.get'(raw, deps, ctx) {
    requireShelfPage(ctx);
    const id = parseSnapshotId(raw);
    const snapshot = await snapshotDetail(deps.api, deps.db, id);
    if (!snapshot) throw new NotFound();
    return { snapshot };
  },

  async 'snapshots.restore'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || !isString(raw.id) || raw.id.length === 0 || raw.id.length > 100) {
      throw new BadRequest();
    }
    if (Object.keys(raw).some((k) => !['id', 'windowIds', 'confirmed'].includes(k))) {
      throw new BadRequest();
    }
    if (raw.confirmed !== undefined && typeof raw.confirmed !== 'boolean') throw new BadRequest();
    let windowIds: number[] | undefined;
    if (raw.windowIds !== undefined) {
      if (
        !Array.isArray(raw.windowIds) ||
        raw.windowIds.length === 0 ||
        raw.windowIds.length > 200 ||
        !raw.windowIds.every((n) => Number.isSafeInteger(n))
      ) {
        throw new BadRequest();
      }
      windowIds = raw.windowIds as number[];
    }
    const reply = await runSnapshotRestore(deps, {
      id: raw.id,
      ...(windowIds === undefined ? {} : { windowIds }),
      ...(raw.confirmed === undefined ? {} : { confirmed: raw.confirmed }),
    });
    if (reply.status === 'not-found') throw new NotFound();
    return reply;
  },

  async 'snapshots.restoreTab'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).length !== 3 ||
      !isString(raw.id) ||
      raw.id.length === 0 ||
      raw.id.length > 100 ||
      !Number.isSafeInteger(raw.windowId) ||
      !Number.isSafeInteger(raw.tabIndex) ||
      (raw.tabIndex as number) < 0
    ) {
      throw new BadRequest();
    }
    // The tab opens in the window of the page that asked.
    const sender =
      ctx?.senderTabId === undefined
        ? undefined
        : await deps.api.tabs.get(ctx.senderTabId).catch(() => undefined);
    const reply = await runSnapshotTabRestore(
      deps.api,
      deps.db,
      { id: raw.id, windowId: raw.windowId as number, tabIndex: raw.tabIndex as number },
      sender?.windowId
    );
    if (reply.status === 'not-found') throw new NotFound();
    return reply;
  },

  async 'performance.status'(raw, deps) {
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return deps.performance.status();
  },

  async 'performance.get'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return { view: await deps.performance.view() };
  },

  async 'performance.set'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || !Object.hasOwn(raw, 'patch') || Object.keys(raw).length !== 1) {
      throw new BadRequest();
    }
    let patch: PerformancePatch;
    try {
      patch = validatePerformancePatch(raw.patch);
    } catch (e) {
      if (e instanceof InvalidSettingsError) throw new BadRequest();
      throw e;
    }
    const settings = await deps.locks.request('tagged-settings', () =>
      updatePerformanceSettings(deps.api, patch)
    );
    // Apply now (alarms, the offscreen document, low power); the storage listener does the same
    // for a change from another device.
    await deps.performance.sync().catch(() => undefined);
    return { settings };
  },

  async 'performance.flagged'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).length !== 1 ||
      !(FLAG_ACTIONS as readonly unknown[]).includes(raw.action)
    ) {
      throw new BadRequest();
    }
    return deps.performance.flagAction(raw.action as FlagAction);
  },

  async 'performance.lowPower'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || Object.keys(raw).length !== 1 || typeof raw.on !== 'boolean') {
      throw new BadRequest();
    }
    return deps.performance.setManual(raw.on);
  },

  async 'snapshots.delete'(raw, deps, ctx) {
    requireShelfPage(ctx);
    return { deleted: await deleteSnapshot(deps.db, parseSnapshotId(raw)) };
  },

  async 'shelf.state'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return shelfPreview(deps);
  },

  async 'shelf.groupsNotice.dismiss'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    await dismissGroupsNotice(deps.db);
    return { dismissed: true as const };
  },

  async 'shelf.sweep'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    const result = await runShelfSweep(deps);
    return { summary: summariseSweep(result), result };
  },

  async 'shelf.shelve'(raw, deps, ctx) {
    requireShelfPage(ctx);
    const args = raw as { tabId?: unknown } | null;
    if (!args || !isTabId(args.tabId) || Object.keys(args).length !== 1) throw new BadRequest();
    const result = await shelveOneTab(deps, args.tabId);
    return { summary: summariseShelveOne(result), result };
  },

  async 'shelf.undo'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw)) throw new BadRequest();
    const id = raw.id;
    if (id !== undefined && (!isString(id) || id.length === 0 || id.length > 200)) {
      throw new BadRequest();
    }
    const result = await undoShelf(deps.api, deps.db, id === undefined ? { last: true } : { id }, {
      ...deps,
      active: false,
    });
    return { summary: summariseUndo(result), result };
  },

  async 'shelf.settings.set'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || !Object.hasOwn(raw, 'patch')) throw new BadRequest();
    let patch: Partial<ShelfSettings>;
    try {
      patch = validateShelfPatch(raw.patch);
    } catch (e) {
      if (e instanceof InvalidSettingsError) throw new BadRequest();
      throw e;
    }
    const settings = await deps.locks.request('tagged-settings', () =>
      updateShelfSettings(deps.api, patch)
    );
    // Reschedule now; the storage.onChanged listener does the same for other devices.
    await syncShelfAlarm(deps.api, settings, deps.now).catch(() => undefined);
    return { settings };
  },

  async 'settings.get'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    const [tags, search] = await Promise.all([
      readSection(deps.api, 'tags'),
      readSection(deps.api, 'search'),
    ]);
    return { tags, search };
  },

  async 'settings.set'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      !Object.hasOwn(raw, 'patch') ||
      (raw.section !== 'tags' && raw.section !== 'search') ||
      Object.keys(raw).length !== 2
    ) {
      throw new BadRequest();
    }
    const section = raw.section;
    let patch: Partial<TagsSettings> | Partial<SearchSettings>;
    try {
      patch = validateSectionPatch(section, raw.patch);
    } catch (e) {
      if (e instanceof InvalidSettingsError) throw new BadRequest();
      throw e;
    }
    const before = section === 'tags' ? (await readSection(deps.api, 'tags')).titleTags : undefined;
    const reply = await deps.locks.request('tagged-settings', async () => {
      await updateSection(deps.api, section, patch as never);
      const [tags, search] = await Promise.all([
        readSection(deps.api, 'tags'),
        readSection(deps.api, 'search'),
      ]);
      return { tags, search };
    });
    // Turning `#tags` in titles on or off rewrites the Tagged-tree titles (only those).
    if (section === 'tags' && before !== undefined && reply.tags.titleTags !== before) {
      const titles = await applyTitleTags(deps, reply.tags.titleTags);
      return { ...reply, titles: { rewritten: titles.rewritten } };
    }
    return reply;
  },

  async 'retrieval.stats'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    const [stats, search] = await Promise.all([
      readRetrievalStats(deps.db, deps.now()),
      readSection(deps.api, 'search'),
    ]);
    return { ...stats, enabled: search.retrievalCounter };
  },

  async 'retrieval.clear'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    await clearRetrievals(deps.db);
    return { cleared: true };
  },

  async 'adopt.get'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return {
      selection: await loadSelection(deps.api, deps.db),
      progress: readProgress(deps.db),
      ...(lastAdopt.has(deps.db) ? { last: lastAdopt.get(deps.db) } : {}),
    };
  },

  async 'adopt.tree'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return { folders: await folderTree(deps.api, deps.db) };
  },

  async 'adopt.set'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).length !== 2 ||
      typeof raw.all !== 'boolean' ||
      !isStringArray(raw.folderIds, 2000, 100) ||
      raw.folderIds.some((id) => id.trim() === '')
    ) {
      throw new BadRequest();
    }
    const next = { all: raw.all, folderIds: raw.folderIds };
    const done = await deps.locks.request(ADOPT_LOCK, () =>
      setAdoption({ api: deps.api, db: deps.db, now: deps.now, sites: deps.sites }, next)
    );
    lastAdopt.set(deps.db, done.result);
    return done;
  },

  async 'adopt.status'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return { progress: readProgress(deps.db) };
  },

  async 'data.export'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return buildExport(deps.api, deps.db, {
      now: deps.now,
      appVersion: deps.appVersion,
      sites: deps.sites,
    });
  },

  async 'data.import'(raw, deps, ctx) {
    requireShelfPage(ctx);
    // The size cap and every content check live in the validator, which runs before any write.
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).length !== 2 ||
      !isString(raw.json) ||
      typeof raw.includeSettings !== 'boolean'
    ) {
      throw new BadRequest();
    }
    return importExport(deps, raw.json, { includeSettings: raw.includeSettings });
  },

  async 'data.reset'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || Object.keys(raw).length !== 1 || raw.confirm !== RESET_CONFIRM) {
      throw new BadRequest();
    }
    return resetData(deps);
  },

  async 'data.notice'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return { notice: (await getNotice(deps.db)) ?? null };
  },

  async 'data.notice.dismiss'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).length !== 1 ||
      !isString(raw.id) ||
      raw.id.length === 0 ||
      raw.id.length > 100
    ) {
      throw new BadRequest();
    }
    return { dismissed: await dismissNotice(deps.db, raw.id) };
  },
};

export interface MessageRouter {
  warm(): Promise<void>;
  /** The palette's ranked results for `input` (open tabs in MRU order, then the archive). For the omnibox. */
  search(input: string): Promise<RankedResult[]>;
  handle(message: unknown, sender: SenderLike | undefined): Promise<MessageResponse> | undefined;
}

const senderTabId = (sender: SenderLike): number | undefined => {
  const id = (sender.tab as { id?: unknown } | null | undefined)?.id;
  return isTabId(id) ? id : undefined;
};

export interface PopoverPortLike {
  name: string;
  sender?: SenderLike;
  postMessage(message: unknown): void;
  disconnect(): void;
  onDisconnect: { addListener(listener: () => void): void };
}

/**
 * Tracks a live `/popover.html` iframe across SPA history updates and revokes its capability as
 * soon as a real document navigation or DOM removal unloads the iframe.
 */
export async function handlePopoverConnect(
  port: PopoverPortLike,
  api: ChromeApi,
  policy: SenderPolicy
): Promise<boolean> {
  if (port.name !== POPOVER_PORT_NAME) return false;
  if (!isTrustedSender(port.sender, policy)) {
    port.disconnect();
    return false;
  }
  const trusted = port.sender as SenderLike;
  const senderUrl = trusted.url as string;
  const tabId = senderTabId(trusted);
  if (new URL(senderUrl).pathname !== '/popover.html' || tabId === undefined) {
    port.disconnect();
    return false;
  }
  let disconnected = false;
  let activeHash: string | undefined;
  const revokeActive = () => {
    if (!activeHash) return;
    const hash = activeHash;
    activeHash = undefined;
    void revokePopoverCapabilityIfHashMatches(api, tabId, hash).catch(() => undefined);
  };
  port.onDisconnect.addListener(() => {
    disconnected = true;
    revokeActive();
  });
  const grant = await getPopoverCapability(api, tabId, senderUrl);
  if (!grant) {
    port.disconnect();
    return false;
  }
  activeHash = grant.hash;
  if (disconnected) {
    revokeActive();
    return false;
  }
  try {
    port.postMessage({ ok: true });
  } catch {
    revokeActive();
    return false;
  }
  return true;
}

export function createMessageRouter(deps: MessageDeps, policy: SenderPolicy): MessageRouter {
  const locks = deps.locks ?? createInMemoryLockManager();
  const { sites } = deps;
  const full: FullDeps = {
    ...deps,
    locks,
    sites,
    archive: deps.archive ?? new ArchiveIndex(),
    appVersion: deps.appVersion ?? '0.0.0',
    extensionOrigin: deps.extensionOrigin ?? policy.origin,
    isPrivate: (url) => sites.isPrivateUrl(url),
    performance:
      deps.performance ??
      createPerformanceRuntime({
        api: deps.api,
        db: deps.db,
        mru: deps.mru,
        locks,
        now: deps.now,
        sites,
        ...(deps.extensionOrigin === undefined ? {} : { extensionOrigin: deps.extensionOrigin }),
      }),
    defaultTagsFor: (url) => (sites.isPrivateUrl(url) ? [] : sites.resolve(url).fields.defaultTags),
  };
  return {
    async search(input) {
      await sites.ready();
      return (await runPaletteQuery(full, input)).results;
    },
    async warm() {
      try {
        await syncArchive(full);
      } catch (e) {
        console.error('[tagged] archive warm-up failed', e);
      }
    },
    handle(message, sender) {
      const request = message as Partial<MessageRequest> | null | undefined;
      if (typeof request !== 'object' || request === null || request.type !== MESSAGE_TYPE) {
        return undefined;
      }
      if (!isTrustedSender(sender, policy))
        return Promise.resolve({ ok: false, error: 'rejected' });
      const trusted = sender as SenderLike;
      const pathname = new URL(trusted.url as string).pathname;
      const authorize = async (): Promise<MessageResponse> => {
        await full.sites.ready(); // the private guard answers from a loaded cache from here on
        const sTabId = senderTabId(trusted);
        let handlerCtx: HandlerContext = {
          pathname,
          senderTabId: sTabId,
          policyOrigin: policy.origin,
          shelfPages: policy.shelfPages ?? DEFAULT_SHELF_PAGES,
        };
        if (pathname === '/popover.html') {
          const grant =
            sTabId === undefined
              ? null
              : await getPopoverCapability(full.api, sTabId, trusted.url as string);
          if (!grant) {
            return { ok: false, error: 'rejected' };
          }
          handlerCtx = {
            ...handlerCtx,
            popover: { tabId: sTabId as number, mode: grant.mode },
          };
        }
        const op = request.op;
        if (!isString(op) || !Object.hasOwn(handlers, op))
          return { ok: false, error: 'unknown-op' };
        if (op === 'popover.close') {
          if (pathname !== '/popover.html' || !isPlainEmptyObject(request.args)) {
            return { ok: false, error: 'bad-request' };
          }
          const tabId = senderTabId(trusted) as number;
          await full.api.scripting.executeScript({
            target: { tabId },
            func: removePopoverFrame,
          });
          await revokePopoverCapability(full.api, tabId);
          return { ok: true, value: { closed: true } };
        }
        try {
          const value = await (
            handlers[op as MessageOp] as (
              args: unknown,
              d: FullDeps,
              ctx?: HandlerContext
            ) => Promise<unknown>
          )(request.args, full, handlerCtx);
          return { ok: true, value } as MessageResponse;
        } catch (e) {
          if (e instanceof BadRequest) return { ok: false, error: 'bad-request' };
          if (e instanceof NotFound) return { ok: false, error: 'not-found' };
          if (e instanceof PrivateWindow) return { ok: false, error: 'private-window' };
          console.error('[tagged] message failed', op, e);
          return { ok: false, error: 'failed' };
        }
      };
      return authorize().catch((e: unknown) => {
        console.error('[tagged] authorization or popover close failed', e);
        return { ok: false, error: 'failed' };
      });
    },
  };
}

export async function sendMessage<K extends MessageOp>(
  send: (message: unknown) => Promise<unknown>,
  op: K,
  args: MessageMap[K]['args']
): Promise<MessageMap[K]['result']> {
  const reply = (await send({ type: MESSAGE_TYPE, op, args } satisfies MessageRequest<K>)) as
    | MessageResponse<K>
    | undefined;
  if (reply && !reply.ok && reply.error === 'private-window') {
    throw new Error(PRIVATE_WINDOW_MESSAGE);
  }
  if (!reply?.ok) throw new Error(`Tagged message ${op} failed: ${reply?.error ?? 'no reply'}`);
  return reply.value;
}
