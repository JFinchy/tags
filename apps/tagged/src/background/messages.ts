import { type RecogniseOptions, workObjectMatchKey } from '@tag-manager/url';
import type { AiService } from '../domain/ai/service';
import { undoTidyStash } from '../domain/ai/tidy-undo';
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
import { describeClosed } from '../domain/bulk/close';
import { tabUrl } from '../domain/bulk/plan';
import { releaseAllSites } from '../domain/calm/access';
import {
  type ActiveGroupContext,
  isValidCommandId,
  listCommands,
  MAX_RESTORE_GROUPS_IN_PALETTE,
  openThreadCommandId,
  type PaletteCommandId,
  type PaletteCommandItem,
  parseOpenDeviceId,
  parseOpenReviewId,
  parseOpenThreadId,
  parseOpenWorkspaceId,
  parseRestoreGroupId,
} from '../domain/commands';
import type { FetchLike } from '../domain/context/dead-links';
import { hasSessions, listDeviceTabs, openDeviceTab } from '../domain/context/devices';
import { groupWithChildren } from '../domain/context/group-tree';
import { applyTagRules, learnedRuleFor } from '../domain/context/learned';
import { descendantsOf, openedFrom } from '../domain/context/lineage';
import {
  buildExport,
  type ImportOutcome,
  importExport,
  RESET_CONFIRM,
  type ResetResult,
  resetData,
} from '../domain/data';
import type { ImportMade } from '../domain/data/import';
import type { TagColor, TaggedDb } from '../domain/db';
import { applyChosen } from '../domain/dev/auto-user';
import { compareEnvironments, openBeside } from '../domain/dev/compare';
import {
  byRelevance,
  DevInputError,
  type Environment,
  swapOrigin,
} from '../domain/dev/environments';
import { presetMemoryKey, type QueryPreset, togglePreset } from '../domain/dev/presets';
import {
  type AuthProfile,
  type ProfileCookie,
  pickCookieFields,
  profileOrigin,
} from '../domain/dev/profiles';
import {
  type CookieInput,
  deleteEnvironment,
  deletePreset,
  deleteProfile,
  listEnvironments,
  listPresets,
  listProfiles,
  saveEnvironment,
  savePreset,
  saveProfile,
} from '../domain/dev/store';
import {
  flaggedDuplicateIds,
  type NoTwinsState,
  readNoTwinsState,
  refreshNoTwins,
} from '../domain/duplicates';
import type { GithubService } from '../domain/github/service';
import { groupUngroupedTabs, summariseGrouping, undoGrouping } from '../domain/groups';
import { inSharedGroup, sharedGroupIdsOrUnknown } from '../domain/groups/shared';
import { createHistoryAdapters } from '../domain/history/adapters';
import { importRunPayload } from '../domain/history/adapters/saved-adapters';
import { withCopiesLeft } from '../domain/history/adapters/tabs-adapters';
import { clearHistory } from '../domain/history/clear';
import {
  type HistoryStepResult,
  listHistory,
  redoHistoryStep,
  undoHistoryStep,
} from '../domain/history/store';
import type { ListedStep } from '../domain/history/types';
import { isLayoutCommand, runLayoutCommand } from '../domain/layouts/commands';
import { withPartners } from '../domain/layouts/pairs';
import { canSwap, splitIdOf } from '../domain/layouts/panes';
import { copiedUrl, formatMarkdownLink, formatMarkdownLinks } from '../domain/markdown';
import { focusTab, type MruTracker } from '../domain/mru';
import type { OmniboxResult } from '../domain/omnibox/suggestions';
import { searchLikeDialog } from '../domain/omnibox/tab-list';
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
import type { MeaningService, MeaningStatus } from '../domain/search/service';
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
  workCollapseOptions,
} from '../domain/settings';
import {
  type DeveloperSettings,
  type DeveloperSettingsPatch,
  readDeveloperSettings,
  updateDeveloperSettings,
  validateDeveloperPatch,
} from '../domain/settings/developer-settings';
import {
  type LookPatch,
  type LookSettings,
  readLookSettings,
  updateLookSettings,
  validateLookPatch,
} from '../domain/settings/look-settings';
import { readUiNext } from '../domain/settings/ui-next';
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
  createDefaultTagsFor,
  createSiteRegistry,
  InvalidSiteRuleError,
  MAX_PATTERN_LENGTH,
  resolveSiteRules,
  SitePatternError,
  type SiteRegistry,
  type SiteResolution,
  validateSitePattern,
} from '../domain/sites';
import { goHome, homeTarget } from '../domain/sites/home';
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
  UNTIL_LIMIT_MS,
  validWakeAt,
  wakeDueSnoozes,
} from '../domain/snooze';
import { spaceNames, untilText } from '../domain/snooze/until';
import { restoreStashedGroup, stashGroup, stashTabs, stashWindow } from '../domain/stash';
import { removeTab } from '../domain/stash/remove';
import { cannotUndo, dropKept, STORED_LOCK } from '../domain/stored/kept';
import {
  keptByRule,
  type SuspendSkipReason,
  summariseSuspend,
  suspendTabs,
} from '../domain/suspend';
import { buildTabList } from '../domain/tabs/list';
import { siteOf, suggestTags, suggestTagsForUrl, tagPage } from '../domain/tags';
import { ancestorNames, effectiveColors, sameTag } from '../domain/tags/match';
import { colorForName, fold } from '../domain/tags/names';
import { matchKeyOf, normalisedKey, pageIdentityKeys, webScheme } from '../domain/url-key';
import {
  createVisibilityFilter,
  frontTabId,
  readPresentingState,
} from '../domain/visibility/filter';
import { chipOf } from '../domain/work/chip';
import { chatLink } from '../domain/work/copy';
import { workOptions } from '../domain/work/options';
import { mentions, parseRef, refId, refName, resolveRef, type ThreadRef } from '../domain/work/ref';
import { planReview } from '../domain/work/review';
import { githubRepos, recentFirst, urlOf, usableTabs } from '../domain/work/tabs';
import {
  type Elsewhere,
  listWorkspaces,
  saveGroupAsWorkspace,
  syncLinks,
} from '../domain/workspaces';
import { THREAD_PREFIX } from '../domain/workspaces/links';
import {
  type ChromeApi,
  PRIVATE_WINDOW_MESSAGE,
  TAB_GROUP_ID_NONE,
  type Tab,
} from '../platform/chrome-api';
import { createInMemoryLockManager, type LockManager, STASH_LOCK } from '../platform/locks';
import { getOrCreateSessionId } from '../platform/session';
import { accessOf, isAllowed, type Place } from './access';
import {
  BULK_CLOSE_COMMANDS,
  type BulkCommandReply,
  recordBulkClose,
  runBulkClose,
  runBulkUndo,
  runBulkUndoLast,
  runMoveSite,
  runSort,
} from './bulk';
import {
  markPartUndone,
  openRecorded,
  recordShelved,
  recordStash,
  recordTagged,
} from './closed-steps';
import { describeAsking, jumpToPreviousTab, stashSummaryDetails, summariseStash } from './commands';
import { type FullSpot, fullHash, isFullSpot } from './full-spots';
import { bridgeLegacyUndo, recordHistorySafe, shownRow, stepLeftBy } from './history-wire';
import { meaningRows } from './meaning';
import { type AboutMessages, createAboutHandlers } from './messages.about';
import { type AiMessages, createAiHandlers } from './messages.ai';
import { type BeenMessages, createBeenHandlers } from './messages.been';
import { type CalmMessages, createCalmHandlers } from './messages.calm';
import { type ContextMessages, createContextHandlers } from './messages.context';
import { createDayHandlers, type DayMessages } from './messages.day';
import {
  createGithubHandlers,
  type GithubMessages,
  githubCommands,
  githubLookup,
  runOpenPreview,
  runOpenReview,
} from './messages.github';
import { createImporterHandlers, type ImporterMessages } from './messages.importers';
import { createLayoutHandlers, type LayoutMessages } from './messages.layouts';
import { createNewsHandlers, type NewsMessages } from './messages.news';
import { createOldHandlers, type OldMessages } from './messages.old';
import { createOnboardingHandlers, type OnboardingMessages } from './messages.onboarding';
import { createPathsHandlers, type PathsMessages } from './messages.paths';
import { createPickupHandlers, type PickupMessages } from './messages.pickup';
import { createPileHandlers, type PileMessages } from './messages.pile';
import { createProjectHandlers, type ProjectMessages } from './messages.project';
import { createQuotesHandlers, type QuotesMessages } from './messages.quotes';
import {
  addTabsAndKeys,
  createReadingHandlers,
  type ReadingMessages,
  runReadingUndo,
} from './messages.reading';
import { createRequestHandlers, type RequestMessages } from './messages.request';
import { createStoredHandlers, type StoredMessages } from './messages.stored';
import { createTabsHandlers, type TabsMessages } from './messages.tabs';
import {
  createTabsEditHandlers,
  ensureLastWindowTab,
  type TabsEditMessages,
} from './messages.tabs-edit';
import { createTagHandlers, type TagMessages } from './messages.tags';
import { createTrailHandlers, type TrailMessages } from './messages.trail';
import {
  createUntilHandlers,
  parseUntil,
  saidUntil,
  type UntilArg,
  type UntilMessages,
} from './messages.until';
import { createUsersHandlers, type UsersMessages } from './messages.users';
import { createWeekHandlers, type WeekMessages } from './messages.week';
import { createWorkspaceHandlers, type WorkspaceMessages } from './messages.workspaces';
import { openArchivePage } from './open';
import {
  getPopoverCapability,
  POPOVER_PORT_NAME,
  type PopoverMode,
  popupWantsTag,
  rememberPopupMode,
  removePopoverFrame,
  revokePopoverCapability,
  revokePopoverCapabilityIfHashMatches,
} from './popover';
import {
  cleanAnswer,
  cleanSearch,
  createPresentingHandlers,
  type PresentingMessages,
  shownWhilePresenting,
} from './presenting';
import { MESSAGE_TYPE, sendMessage } from './send';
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
export { MESSAGE_TYPE, sendMessage };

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

export interface MessageMap
  extends ImporterMessages,
    OnboardingMessages,
    CalmMessages,
    TagMessages,
    PresentingMessages,
    WorkspaceMessages,
    AboutMessages,
    ProjectMessages,
    PickupMessages,
    AiMessages,
    ContextMessages,
    NewsMessages,
    DayMessages,
    GithubMessages,
    LayoutMessages,
    RequestMessages,
    ReadingMessages,
    TabsMessages,
    TabsEditMessages,
    PathsMessages,
    PileMessages,
    UntilMessages,
    TrailMessages,
    QuotesMessages,
    OldMessages,
    BeenMessages,
    WeekMessages,
    StoredMessages,
    UsersMessages {
  /** Meaning search (M4). `query` answers any palette page; the rest only the full tab. */
  'meaning.query': {
    args: { input: string; chips?: string[] };
    result: { results: RankedResult[]; terms: string[] };
  };
  'meaning.status': { args: Record<string, never>; result: MeaningStatus | null };
  'meaning.set': { args: { enabled?: boolean; indexAll?: boolean }; result: MeaningStatus | null };
  'meaning.model': {
    args: { action: 'retry' | 'cancel' | 'remove' | 'deleteText' };
    result: MeaningStatus | null;
  };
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
    /** `exact`: only these. Otherwise the other pane of a split view goes with its tab. */
    args: { tabIds: number[]; exact?: boolean };
    result: { summary: string; stashed: number };
  };
  /** `reopen`: the palette lost the keyboard right after opening; try the toolbar popup. */
  'full.open': { args: { spot: FullSpot }; result: { opened: true } };
  'history.clear': { args: Record<string, never>; result: { cleared: number } };
  'history.list': { args: { limit?: number }; result: { entries: ListedStep[] } };
  'history.undo': { args: { id: string }; result: HistoryStepResult };
  'history.redo': { args: { id: string }; result: HistoryStepResult };
  'popover.close': { args: { reopen?: true }; result: { closed: true } };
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
    /**
     * The tags a site rule pre-fills for this page (empty for a private page or when no rule
     * has any). `title` rides along so a title-keyed ticket (`ENG-142` in the tab title) shows
     * in the palette exactly as the subsequent stash will apply it (§7.17, review #5).
     */
    args: { url: string; title?: string };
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
    /** `add`: "Add them" on a thread's group. */
    args: { id: PaletteCommandId; confirm?: string; add?: boolean };
    result: {
      summary: string;
      clipboardText?: string;
      closeSurface?: boolean;
      /** Above 10 tabs, or a restore: show the prompt; Enter runs the command again with the token. */
      confirm?: BulkCommandReply['confirm'];
      /** After a bulk close: Undo (`tabs.bulkUndo`) brings exactly those tabs back. */
      undo?: BulkCommandReply['undo'];
      /** `>open`: matches left where they are, and how many "Add them" would bring in. */
      elsewhere?: Elsewhere[];
      more?: number;
    };
  };
  'tabs.bulkUndo': {
    args: { id: string };
    result: { summary: string; restored: number };
  };
  'dev.list': {
    /** The `!` palette rows (§7.6): stored environments, presets and profiles by folded name. */
    args: { filter: string };
    result: {
      items: Array<{
        /** `pr` is computed for `!pr 482`, never stored. */
        kind: 'environment' | 'preset' | 'profile' | 'pr';
        id: string;
        name: string;
        /** Origin / params / pattern, for the row's second line. */
        detail: string;
        /** Profiles only: the host permission it needs, and whether it also sets cookies. */
        origin?: string;
        cookies?: boolean;
      }>;
    };
  };
  'dev.run': {
    /** Applies the highlighted `!` row to the tab the palette was opened over. */
    args: { kind: 'environment' | 'preset' | 'profile' | 'pr'; id: string };
    result: {
      summary: string;
      outcome:
        | 'switched'
        | 'on'
        | 'off'
        | 'applied'
        | 'partial'
        | 'failed'
        | 'page-changed'
        | 'no-match'
        | 'denied'
        | 'refused';
      /** Set on `denied`: which optional permission is missing (§7.2). */
      missing?: 'host' | 'cookies';
    };
  };
  'dev.compare': {
    /** Same path, two environments side by side (§7.13, §7.15). */
    args: { id: string };
    result: { summary: string; mode: 'split' | 'tiled' | 'window' | 'refused' };
  };
  'dev.profiles.save': {
    /** Create (no `id`) or update. Full tab only. A `null` or absent value keeps the stored one. */
    args: {
      id?: string;
      name: string;
      pattern: string;
      port?: number;
      localStorage?: Record<string, string | null>;
      cookies?: CookieInput[];
      /** Left out: what is stored stays. */
      about?: string;
      auto?: boolean;
    };
    /** Never carries values. */
    result: { profile?: ProfileView; error?: string };
  };
  /** One profile for the editor: names and flags, no values. Full tab only. */
  'dev.profiles.get': { args: { id: string }; result: { profile: ProfileView } };
  /** Reads ONE stored value, on the person's click. Full tab only. */
  'dev.profiles.reveal': {
    args: { id: string; kind: 'localStorage' | 'cookie'; key: string };
    result: { value: string };
  };
  'dev.profiles.delete': { args: { id: string }; result: { deleted: boolean } };
  'dev.environments.save': {
    /** `site`: the one it is another address of. Left out: what is stored stays. */
    args: { id?: string; label: string; origin: string; site?: string };
    result: { environment?: Environment; error?: string };
  };
  'dev.environments.delete': { args: { id: string }; result: { deleted: boolean } };
  'dev.presets.save': {
    args: { id?: string; name: string; params: Record<string, string> };
    result: { preset?: QueryPreset; error?: string };
  };
  'dev.presets.delete': { args: { id: string }; result: { deleted: boolean } };
  'snooze.presets': {
    args: { locale?: string };
    result: { presets: SnoozePreset[]; badge: number };
  };
  'snooze.create': {
    /** One of `tabIds` and `scope` (the palette's own tab or its group), and of `wakeAt` and `until`. */
    args: { tabIds?: number[]; scope?: 'tab' | 'group'; wakeAt?: number; until?: UntilArg };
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
    /** `step`: what to undo it by, when it closed something. */
    result: { summary: string; result: ShelfSweepResult; step?: string };
  };
  'shelf.shelve': {
    args: { tabId: number };
    result: { summary: string; result: ShelveOneResult };
  };
  /** "Keep open": the Shelf leaves the tab alone until it closes, over restarts too. */
  'shelf.keep': { args: { tabId: number; on: boolean }; result: { kept: boolean } };
  'shelf.undo': {
    /** `ids`: everything one close took, from its `undoIds`. Neither: the most recent one. */
    args: { id?: string; ids?: string[] };
    result: { summary: string; result: UndoResult };
  };
  'shelf.settings.set': {
    args: { patch: Partial<ShelfSettings> };
    result: { settings: ShelfSettings };
  };
  /** The Developer section (§7.9): switches, providers and ticket prefixes. */
  'developer.get': { args: Record<string, never>; result: { settings: DeveloperSettings } };
  'developer.set': {
    args: { patch: DeveloperSettingsPatch };
    result: { settings: DeveloperSettings };
  };
  'settings.get': {
    args: Record<string, never>;
    result: Sections;
  };
  'settings.set': {
    args:
      | { section: SettingsSection; patch: Partial<TagsSettings> | Partial<SearchSettings> }
      | { section: 'look'; patch: LookPatch };
    result: Sections & { titles?: { rewritten: number } };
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
  /** What it waits for, to come after "until"; `wakeAt` is then the limit. */
  until?: string;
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
      error:
        | 'rejected'
        | 'unknown-op'
        | 'bad-request'
        | 'failed'
        | 'not-found'
        | 'private-window'
        | 'presenting';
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
  github?: GithubService;
  api: ChromeApi;
  db: TaggedDb;
  mru: Pick<MruTracker, 'order' | 'previousTab' | 'activations' | 'flush' | 'kept' | 'keep'>;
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
  /** The dead-link check's network (tests inject both). */
  fetch?: FetchLike;
  online?: () => boolean;
  /** Meaning search. Absent: its operations answer as if the feature were off. */
  meaning?: MeaningService;
  /** On-device help. Absent: its operations answer as if nothing were available. */
  ai?: AiService;
}

/**
 * What a handler is given. `isPrivate`, `defaultTagsFor` and `leftPrivate` handling reach every
 * stash through `deps` itself (it is passed as the stash options), so a new stash path cannot
 * forget them.
 */
type FullDeps = Required<Omit<MessageDeps, 'meaning' | 'ai' | 'fetch' | 'online' | 'github'>> & {
  fetch?: FetchLike;
  online?: () => boolean;
  meaning?: MeaningService;
  ai?: AiService;
  github?: GithubService;
  isPrivate: (url: string) => boolean;
  /** The site rule’s defaults plus §7.17 auto-tags; async (it reads the Developer settings). */
  defaultTagsFor: (url: string, title?: string) => Promise<readonly string[]>;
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

async function privatelyAsked(deps: FullDeps, ctx: HandlerContext | undefined, url: string) {
  return (await inPrivateWindow(deps, ctx)) || (await onlyOpenPrivately(deps, url));
}

/** Refuses a write that would keep something from a private window. */
async function refusePrivate(deps: FullDeps, ctx: HandlerContext | undefined, url: string) {
  if (await privatelyAsked(deps, ctx, url)) throw new PrivateWindow();
}

/** Commands that save, tag or carry a page off the tab they act on. */
const SAVING_COMMANDS: ReadonlySet<string> = new Set([
  'stash-tab',
  'stash-window',
  'stash-group',
  'stash-tree',
  'group-tree',
  'snooze-tab',
  'snooze-group',
  'add-reading',
  'add-reading-close',
  'mark-site-private',
  'add-site-rule',
  'save-group-workspace',
  // Opens the page's URL as new tabs, which a normal window would put in its history.
  'review-pr',
  'open-preview',
  'shelve-merged',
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
  /** Classified by the router from the sender URL and (for the dialog) its capability grant. */
  place?: Place;
  popover?: { tabId: number; mode: PopoverMode };
  /** Target tabs only in the surface's own window (`request.*`). */
  ownWindow?: boolean;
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
  policyOrigin: string,
  windowId?: number
): Promise<Tab | undefined> {
  const [tabs, order] = await Promise.all([
    deps.api.tabs.query(windowId === undefined ? {} : { windowId }),
    deps.mru.order(),
  ]);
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
      ? await latestNonExtensionTab(
          deps,
          ctx.policyOrigin,
          ctx.ownWindow ? active.windowId : undefined
        )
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
        ? await latestNonExtensionTab(deps, ctx.policyOrigin, ctx.ownWindow ? windowId : undefined)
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
/** Undo puts `before` back; without one, the rule was new and Undo removes it. */
/** Two computers can each make a rule for one address: a step is about one, never the others. */
const otherRules = (deps: FullDeps, rule: SiteRule): string[] =>
  deps.sites
    .rules()
    .filter((r) => r.pattern === rule.pattern && r.id !== rule.id)
    .map((r) => r.id);

const recordPrivateRule = (deps: FullDeps, afterRule: SiteRule, before: SiteRule | undefined) =>
  recordHistorySafe(deps.db, {
    kind: 'sites.private',
    label: 'Updated a private site rule',
    place: 'page',
    at: deps.now(),
    parts: [
      {
        id: 'sp-0',
        payload: {
          ruleId: afterRule.id,
          created: before === undefined,
          ...(before ? { beforeRule: before } : {}),
          afterRule,
          others: otherRules(deps, afterRule),
        },
      },
    ],
  });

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

const DEV_OFF = 'Developer features are off. Turn them on in Settings → Developer.';

/** The developer commands this palette can offer (§7.17): `>copy`, `>review PR`, `>open KEY`. */
async function developerCommands(
  deps: FullDeps,
  target: Tab | undefined,
  filter: string
): Promise<{
  dev?: { copyForChat: boolean; review?: string };
  github?: PaletteCommandItem[];
  open: PaletteCommandItem[];
}> {
  const work = await workOptions(deps.api);
  if (!work) return { open: [] };
  await deps.sites.ready();
  const [all, mru] = await Promise.all([deps.api.tabs.query({}), deps.mru.order()]);
  const tabs = recentFirst(usableTabs(all, deps.isPrivate), mru);
  const current = target && target.incognito !== true ? urlOf(target) : '';
  const review = planReview(target ? [target, ...tabs].filter((t) => usable(deps, t)) : tabs, work);
  const dev = {
    copyForChat: chatLink(current, target?.title ?? '', work) !== undefined,
    ...(review ? { review: review.label } : {}),
  };
  const github = await githubCommands(deps, work, all, current);
  const typed = parseRef(/^\s*open\s+(\S+)\s*$/i.exec(filter)?.[1] ?? '');
  if (!typed) return { dev, github, open: [] };
  await syncArchive(deps);
  const ref = resolveRef(
    typed,
    reposInView(deps, all, mru, work).map((r) => r.repo)
  );
  if (!ref) return { dev, github, open: [] };
  return {
    dev,
    github,
    open: [
      {
        id: openThreadCommandId(refId(ref)),
        title: `Open ${refName(ref)} as a tab group`,
        subtitle: 'its pages together; run it again to jump there',
      },
    ],
  };
}

const usable = (deps: FullDeps, tab: Tab) => usableTabs([tab], deps.isPrivate).length > 0;

/** `>open ENG-142` (§7.17): the workspaces group machinery with the thread as the query. */
async function runOpenThread(
  deps: FullDeps,
  id: string,
  windowId: number | undefined,
  confirm: string | undefined,
  add: boolean,
  place: Place | undefined
): Promise<MessageMap['commands.run']['result']> {
  const work = await workOptions(deps.api);
  if (!work) return { summary: DEV_OFF };
  const typed = parseRef(id);
  const ref = typed && resolveRef(typed, []);
  if (!ref) throw new BadRequest();
  const name = refName(ref);
  const at = deps.now();
  await deps.sites.ready();
  const github = await githubLookup(deps, work);
  const workspaceId = `${THREAD_PREFIX}${refId(ref)}`;
  const r = await openRecorded(
    deps,
    place,
    workspaceId,
    { windowId, confirm, add },
    {
      workspace: {
        id: workspaceId,
        name,
        key: fold(name),
        color: colorForName(name),
        include: [],
        exclude: [],
        createdAt: at,
        updatedAt: at,
      },
      matches: (page) => mentions({ ...page, tickets: github?.ticketsOf(page.url) }, ref, work),
    }
  );
  if (r.status === 'confirm') {
    return { summary: r.summary, confirm: { token: r.token, prompt: r.summary } };
  }
  const elsewhere = 'elsewhere' in r ? r.elsewhere : [];
  const more = r.status === 'jumped' ? r.more : 0;
  const undoId = r.status === 'opened' ? r.undoId : undefined;
  // Stay open while there is something to say or take back.
  const report = elsewhere.length > 0 || more > 0 || undoId !== undefined;
  return {
    summary: r.summary,
    closeSurface: (r.status === 'opened' || r.status === 'jumped') && !report,
    ...(report ? { elsewhere, more } : {}),
    ...(undoId === undefined ? {} : { undo: { id: `${GROUP_UNDO_PREFIX}${undoId}` } }),
  };
}

async function runCopyForChat(
  deps: FullDeps,
  tab: Tab | undefined
): Promise<MessageMap['commands.run']['result']> {
  const work = await workOptions(deps.api);
  if (!work) return { summary: DEV_OFF };
  const link =
    tab && tab.incognito !== true ? chatLink(urlOf(tab), tab.title ?? '', work) : undefined;
  if (!link) return { summary: 'This page is not a pull request, issue or ticket.' };
  return { summary: 'Copied for chat', clipboardText: link };
}

const isSubPageOf = (url: string, base: string) =>
  url === base || ['/', '?', '#'].some((c) => url.startsWith(`${base}${c}`));

/** `>review PR` (§7.17): the Files page beside the dev server or preview (§7.15). */
async function runReviewPr(
  deps: FullDeps,
  target: Tab | undefined
): Promise<MessageMap['commands.run']['result']> {
  const work = await workOptions(deps.api);
  if (!work) return { summary: DEV_OFF };
  await deps.sites.ready();
  const [all, mru] = await Promise.all([deps.api.tabs.query({}), deps.mru.order()]);
  const recent = recentFirst(all, mru);
  const tabs = usableTabs(target ? [target, ...recent] : recent, deps.isPrivate);
  const github = await githubLookup(deps, work);
  const plan = planReview(
    [...new Map(tabs.map((t) => [t.id, t])).values()],
    work,
    github?.previewFor
  );
  if (!plan) return { summary: 'No open pull request to review.' };
  // A review already set up is brought forward: no second Files tab, nothing resized again.
  const files = tabs.find((t) => isSubPageOf(urlOf(t), plan.filesUrl));
  if (files) {
    if (plan.page) await focusTab(deps.api, plan.page.id);
    await focusTab(deps.api, files.id);
    return { summary: `Files of ${plan.label} is already open.`, closeSurface: true };
  }
  if (plan.unsure) {
    return {
      summary: `Not sure which preview belongs to ${plan.label}. Switch to the page to review against and run this again.`,
    };
  }
  const page =
    plan.page ??
    (plan.previewUrl
      ? await deps.api.tabs.create({ url: plan.previewUrl, active: true })
      : undefined);
  if (!page) {
    await deps.api.tabs.create({ url: plan.filesUrl, active: true });
    return {
      summary: `No localhost or preview page is open, so only Files of ${plan.label} opened.`,
      closeSurface: true,
    };
  }
  await focusTab(deps.api, page.id);
  const { mode } = await openBeside(deps.api, page, plan.filesUrl);
  const how = mode === 'split' ? 'side by side' : 'in its own window';
  return { summary: `Reviewing ${plan.label} ${how}`, closeSurface: true };
}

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
  const short =
    res.missing === 0
      ? ''
      : ` · ${res.missing} page${res.missing === 1 ? ' is' : 's are'} no longer saved`;
  return {
    summary:
      (res.restoredCount === 0
        ? `Group "${groupLabel(res.title)}" is already open`
        : `Restored group "${groupLabel(res.title)}" (${res.restoredCount} tab${suffix})`) + short,
    // A short restore stays on screen to be read.
    closeSurface: res.missing === 0,
  };
}

async function runStashGroupCommand(
  deps: FullDeps,
  tab: Tab | undefined,
  ctx: HandlerContext | undefined
): Promise<MessageMap['commands.run']['result']> {
  if (!tab || tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE) {
    return { summary: 'Active tab is not in a tab group.' };
  }
  const { groupId, windowId } = tab;
  const members = await deps.api.tabs.query({ groupId });
  const group = (await deps.api.tabGroups.query({ windowId })).find((g) => g.id === groupId);
  const before = members.map((t) => ({
    url: urlOf(t),
    title: t.title ?? '',
    windowId,
    index: t.index,
    groupId,
    ...(group
      ? { group: { title: group.title ?? '', color: group.color, collapsed: group.collapsed } }
      : {}),
  }));
  const result = await stashGroup(deps.api, deps.db, tab.groupId, deps);
  if ('stash' in result) await recordStash(deps, ctx?.place, before, result.stash);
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
  const result = await suspendTabs(deps.api, [target.id], {
    now: deps.now,
    onReplaced: rekeyShelf(deps),
  });
  return { summary: summariseSuspend(result), ...(switched ? { closeSurface: true } : {}) };
}

/**
 * "Suspend other tabs in window": every tab in the window except the one the user is on, pinned
 * tabs and pages Chrome cannot discard. Audible, already-suspended, Keep loaded and likely-call
 * tabs are skipped and counted.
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
  await deps.sites.ready();
  const result = await suspendTabs(deps.api, ids, {
    // Every tab at once, and suspending has no Undo: a likely call is left, not warned about after.
    keepCalls: true,
    now: deps.now,
    onReplaced: rekeyShelf(deps),
    hold: (t) => keptByRule(deps.sites, t),
  });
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

/** The popup standing in for "tag this tab": the active tab of the focused window. */
async function popupTagContext(deps: FullDeps): Promise<PopoverContext | undefined> {
  if (!(await popupWantsTag(deps.api, deps.now()))) return undefined;
  const [tab] = await deps.api.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !isHttpUrl(tab.url) || deps.isPrivate(tab.url)) {
    return { mode: 'tag', tabId: tab?.id ?? -1 };
  }
  const work = await workCollapseOptions(deps.api);
  const tagNames = deps.archive.findForUrl(tab.url, work)?.input.tagNames ?? [];
  return {
    mode: 'tag',
    tabId: tab.id,
    target: { key: `tab:${tab.id}`, url: tab.url, title: tab.title || tab.url, tagNames },
  };
}

function summariseSnooze(r: SnoozeResult): string {
  switch (r.status) {
    case 'snoozed': {
      const asking = r.asking ? ` · ${describeAsking(r.asking)}` : '';
      const when = new Date(r.wakeAt).toLocaleString(undefined, {
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
      });
      return r.group
        ? `Snoozed group "${r.group.trim() || 'Untitled group'}" (${r.tabs} ${r.tabs === 1 ? 'tab' : 'tabs'}) until ${when}${asking}`
        : `Snoozed ${r.tabs} ${r.tabs === 1 ? 'tab' : 'tabs'} until ${when}${asking}`;
    }
    case 'refused':
      return r.error;
    case 'failed':
      return `Could not snooze: ${r.error}`;
  }
}

const snoozeReply = (result: SnoozeResult) => ({ summary: summariseSnooze(result), result });

/** The open tabs `root` opened, never private or incognito ones. */
async function childTabs(deps: FullDeps, root: Tab): Promise<Tab[]> {
  return descendantsOf(await deps.api.tabs.query({}), root.id, deps.isPrivate);
}

/** The person asked for this sweep. What the alarm closes stays out of ⌘Z: the idle list has it. */
const sweepRecorded = (deps: FullDeps, ctx: HandlerContext | undefined) =>
  recordShelved(deps, ctx?.place, 'idle tab', (onShelved) => runShelfSweep({ ...deps, onShelved }));

async function runStaticCommand(
  id: PaletteCommandId,
  deps: FullDeps,
  resolved: ResolvedCommandTarget,
  ctx?: HandlerContext,
  confirm?: string
): Promise<MessageMap['commands.run']['result']> {
  const bulk = await runBulkOrSnapshotCommand(id, deps, resolved, ctx, confirm);
  if (bulk) return bulk;
  if (isLayoutCommand(id)) {
    const tab = resolved.targetTab;
    if (!tab) return { summary: 'No tab to act on.' };
    return { summary: await runLayoutCommand(id, deps, tab) };
  }
  switch (id) {
    case 'stash-tab': {
      if (!resolved.targetTab) return { summary: 'No active tab to stash.' };
      const unit = await withPartners(deps.api, [resolved.targetTab]);
      const result = await stashRecorded(deps, ctx, unit);
      return { summary: summariseStash(result) };
    }
    case 'add-reading':
    case 'add-reading-close': {
      const tab = resolved.targetTab;
      if (!tab) return { summary: 'No tab to add to Reading.' };
      const r = await addTabsAndKeys(deps, [tab.id], [], id === 'add-reading-close', ctx?.place);
      return {
        summary: r.summary,
        ...(r.undo ? { undo: { id: `${READING_UNDO_PREFIX}${r.undo}` } } : {}),
      };
    }
    case 'open-reading':
      return runOpenTaggedTabCommand(deps, ctx?.policyOrigin, '#reading');
    case 'stash-window': {
      if (resolved.windowId === undefined) return { summary: 'No active window to stash.' };
      const open = await deps.api.tabs.query({ windowId: resolved.windowId });
      const before = await Promise.all(open.map((t) => describeClosed(deps.api, t, t.index)));
      const result = await stashWindow(deps.api, deps.db, resolved.windowId, deps);
      await recordStash(deps, ctx?.place, before, result);
      return { summary: summariseStash(result) };
    }
    case 'stash-tree': {
      const root = resolved.targetTab;
      if (!root) return { summary: 'No active tab to stash.' };
      const children = await childTabs(deps, root);
      if (children.length === 0) return { summary: 'This tab opened no tabs.' };
      // `stashTabs` itself leaves tabs in shared groups open (§7.11).
      const result = await stashRecorded(deps, ctx, [root, ...children], { skipPinned: true });
      return { summary: summariseStash(result) };
    }
    case 'group-tree': {
      const root = resolved.targetTab;
      if (!root || root.incognito === true) return { summary: 'This tab cannot be grouped.' };
      const title = siteOf(root.url || root.pendingUrl) ?? '';
      const r = await groupWithChildren(deps, root, deps.isPrivate, title);
      return {
        summary: r.summary,
        ...(r.undoId ? { undo: { id: `${GROUP_UNDO_PREFIX}${r.undoId}` } } : {}),
      };
    }
    case 'other-devices':
      return runOpenTaggedTabCommand(deps, ctx?.policyOrigin, '#settings');
    case 'stash-group':
      return runStashGroupCommand(deps, resolved.targetTab, ctx);
    case 'copy-chat':
      return runCopyForChat(deps, resolved.targetTab);
    case 'review-pr':
      return runReviewPr(deps, resolved.targetTab);
    case 'shelve-merged':
      return runOpenTaggedTabCommand(deps, ctx?.policyOrigin, '#merged');
    case 'open-preview':
      await deps.sites.ready();
      return runOpenPreview(
        deps,
        await workOptions(deps.api),
        resolved.targetTab && resolved.targetTab.incognito !== true ? urlOf(resolved.targetTab) : ''
      );
    case 'do-this':
      // The palette opens its own box for this one.
      return { summary: 'Type what you want done in the palette.' };
    case 'tidy-tabs':
      return runOpenTaggedTabCommand(deps, ctx?.policyOrigin, '#tidy');
    case 'open-workspaces':
      return runOpenTaggedTabCommand(deps, ctx?.policyOrigin, '#workspaces');
    case 'save-group-workspace': {
      const groupId = resolved.targetTab?.groupId;
      const r = await saveGroupAsWorkspace(deps, groupId, deps, confirm);
      return r.confirm
        ? { summary: r.summary, confirm: { token: r.confirm, prompt: r.summary } }
        : { summary: r.summary };
    }
    case 'group-by-workspace':
    case 'group-by-tag':
    case 'group-by-site': {
      if (resolved.windowId === undefined) return { summary: 'No window to group.' };
      const by =
        id === 'group-by-tag' ? 'tag' : id === 'group-by-site' ? 'site' : ('workspace' as const);
      const r = await groupUngroupedTabs(arrangeDeps(deps), resolved.windowId, by);
      await syncLinks(deps);
      return {
        summary: summariseGrouping(r, by),
        ...('undoId' in r && r.undoId ? { undo: { id: `${GROUP_UNDO_PREFIX}${r.undoId}` } } : {}),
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
      return { summary: 'Copied URL', clipboardText: copiedUrl(url) };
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
    case 'back-to-home': {
      await deps.sites.ready();
      const went =
        resolved.targetTab !== undefined &&
        (await goHome(deps.api, resolved.targetTab.id, deps.sites.rules()));
      return { summary: went ? 'Back home.' : 'This tab has no other home to go back to.' };
    }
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
      if (site === undefined || url === undefined || webScheme(url) !== true) {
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
      return { summary: summariseSweep(await sweepRecorded(deps, ctx)) };
    }
    case 'undo-shelf': {
      const result = await undoShelf(deps.api, deps.db, { last: true }, { ...deps, active: true });
      if (result.status === 'undone') await markPartUndone(deps, result.id);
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

/**
 * The central router enforces `ACCESS` (`./access.ts`) before any handler runs. Here we only
 * verify that the handler received a classified context, so nothing bypasses the router.
 */
function requireShelfPage(ctx: HandlerContext | undefined): void {
  if (!ctx?.place) throw new BadRequest();
}

/** `{ id }` and nothing else, for the dev-item deletes. */
/**
 * Toggles a preset, remembering (in memory-only session storage) the query it replaced, so that
 * toggling off puts it back. Keyed by the whole resulting URL without its hash, so one page's
 * query is never restored onto another.
 */
async function toggleRemembered(
  api: ChromeApi,
  preset: QueryPreset,
  url: string,
  isPrivate: (url: string) => boolean
) {
  const storageKey = presetMemoryKey(preset.id);
  const stored = (await api.storage.session.get(storageKey))[storageKey];
  const memory = Array.isArray(stored) ? (stored as Array<{ at: string; before: string }>) : [];
  const where = (href: string) => href.split('#')[0] as string;
  const previous = memory.find((m) => m.at === where(url))?.before;
  const toggled = togglePreset(url, preset.params, previous);
  // Nothing is kept about a private page; toggling off then removes only the preset's own pairs.
  if (toggled.before !== undefined && !isPrivate(url) && !isPrivate(toggled.url)) {
    const entry = { at: where(toggled.url), before: toggled.before };
    const rest = memory.filter((m) => m.at !== entry.at).slice(-19);
    await api.storage.session.set({ [storageKey]: [...rest, entry] });
  }
  return toggled;
}

const PRIVATE_DEV = 'Dev actions are not available in private windows.';

const isOptionalId = (id: unknown) =>
  id === undefined || (isString(id) && id.length > 0 && id.length <= 200);

/** A profile without its values: all a reply may carry. */
export type ProfileView = Pick<
  AuthProfile,
  'id' | 'name' | 'pattern' | 'port' | 'about' | 'auto'
> & {
  localStorage: string[];
  cookies: Array<Omit<ProfileCookie, 'value'>>;
};

function profileView(p: AuthProfile): ProfileView {
  return {
    id: p.id,
    name: p.name,
    pattern: p.pattern,
    ...(p.port === undefined ? {} : { port: p.port }),
    ...(p.about ? { about: p.about } : {}),
    ...(p.auto ? { auto: true } : {}),
    localStorage: Object.keys(p.localStorage ?? {}),
    cookies: (p.cookies ?? []).map((c) => {
      const { value: _value, ...rest } = pickCookieFields(c);
      return rest;
    }),
  };
}

/** Applies a profile and words the outcome. Never puts a value in the reply. */
async function runProfile(
  deps: FullDeps,
  profile: AuthProfile,
  tab: Tab
): Promise<MessageMap['dev.run']['result']> {
  let applied: Awaited<ReturnType<typeof applyChosen>>;
  try {
    applied = await applyChosen(deps, profile, tab);
  } catch (e) {
    if (e instanceof DevInputError) return { summary: e.message, outcome: 'refused' };
    throw e;
  }
  switch (applied.status) {
    case 'no-match':
      return {
        summary: `The ${profile.name} profile does not cover this page (${profile.pattern}${
          profile.port === undefined ? '' : `, port ${profile.port}`
        }).`,
        outcome: 'no-match',
      };
    case 'page-changed':
      return { summary: 'Nothing was applied: the page changed.', outcome: 'page-changed' };
    case 'denied':
      return {
        summary:
          applied.missing === 'host'
            ? `Tagged needs permission for ${profile.pattern}. Reconnect it in Settings → Developer.`
            : `Applying ${profile.name} needs the cookies permission. Allow it in Settings → Developer.`,
        outcome: 'denied',
        missing: applied.missing,
      };
    case 'applied':
      return {
        summary: `Applied ${profile.name} to ${applied.origin} (${applied.localStorage} localStorage, ${applied.cookies} cookies).`,
        outcome: 'applied',
      };
    default:
      return {
        summary: `${applied.localStorage + applied.cookies} of ${applied.total} applied: ${applied.failures.join(', ')} failed (${profile.name} on ${applied.origin}).`,
        outcome: applied.status,
      };
  }
}

function parseDevId(raw: unknown): string {
  const id = (raw as { id?: unknown } | null)?.id;
  if (
    !isPlainObject(raw) ||
    Object.keys(raw).some((k) => k !== 'id') ||
    !isString(id) ||
    id.length === 0 ||
    id.length > 200
  ) {
    throw new BadRequest();
  }
  return id;
}

/** `!pr 482`: pull request 482 of the current or last GitHub tab's repo. */
/** Hosts the person typed into Settings, Developer: environments and https profiles. */
async function addedHosts(deps: FullDeps): Promise<ReadonlySet<string>> {
  const [environments, profiles] = await Promise.all([
    listEnvironments(deps.db),
    listProfiles(deps.db),
  ]);
  const urls = [
    ...environments.map((e) => e.origin),
    ...profiles.map((p) => p.pattern).filter((p) => p.startsWith('https://')),
  ];
  return new Set(urls.map((u) => new URL(u).hostname));
}

async function findPullRequest(deps: FullDeps, number: string) {
  const work = await workOptions(deps.api);
  if (!work || work.providers?.github === false) return undefined;
  await deps.sites.ready();
  await syncArchive(deps);
  const [all, mru] = await Promise.all([deps.api.tabs.query({}), deps.mru.order()]);
  // Only github.com or a host the person named: a lookalike tab must not choose where `!pr` goes.
  const hosts = await addedHosts(deps);
  const repo = reposInView(deps, all, mru, work).find((r) => {
    const { hostname } = new URL(r.origin);
    return hostname === 'github.com' || hosts.has(hostname);
  });
  if (!repo) return undefined;
  const url = `${repo.origin}/${repo.repo}/pull/${Number(number)}`;
  const identity = workObjectMatchKey(url, work);
  const open = recentFirst(usableTabs(all, deps.isPrivate), mru).find(
    (t) => workObjectMatchKey(urlOf(t), work) === identity
  );
  return { url, open, name: `PR #${Number(number)} · ${repo.repo.split('/').pop()}` };
}

async function pullRequestItem(deps: FullDeps, needle: string) {
  const number = /^pr\s*#?([1-9]\d{0,8})$/.exec(needle)?.[1];
  const found = number === undefined ? undefined : await findPullRequest(deps, number);
  if (!number || !found) return [];
  const detail = found.open ? `jump to ${urlOf(found.open)}` : found.url;
  return [{ kind: 'pr' as const, id: number, name: found.name, detail }];
}

async function runPullRequest(
  deps: FullDeps,
  number: string
): Promise<MessageMap['dev.run']['result']> {
  if (!/^[1-9]\d{0,8}$/.test(number)) throw new BadRequest();
  const found = await findPullRequest(deps, number);
  if (!found) return { summary: 'No GitHub tab says which repo that is.', outcome: 'refused' };
  if (found.open) await focusTab(deps.api, found.open.id);
  else await deps.api.tabs.create({ url: found.url, active: true });
  return { summary: `${found.open ? 'Jumped to' : 'Opened'} ${found.name}`, outcome: 'switched' };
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

async function touchCurrent(deps: FullDeps, ctx: HandlerContext | undefined): Promise<void> {
  try {
    const { targetTab } = await resolveCommandTarget(deps, ctx);
    if (!targetTab || targetTab.incognito === true || (await inPrivateWindow(deps, ctx))) return;
    await deps.github?.refresh([urlOf(targetTab)]);
  } catch {
    console.error('[tagged] GitHub refresh failed');
  }
}

/** `@ENG-142`, `@tags#482`: the thread `@` mode was asked for, if it is one. */
function threadFor(
  deps: FullDeps,
  query: ParsedQuery,
  tabs: readonly Tab[],
  mru: readonly number[],
  work: RecogniseOptions
): ThreadRef | undefined {
  const typed = query.mode === 'workspaces' ? parseRef(query.text) : undefined;
  return (
    typed &&
    resolveRef(
      typed,
      reposInView(deps, tabs, mru, work).map((r) => r.repo)
    )
  );
}

/** GitHub repos, the current or last GitHub tab's first, then saved pages'. */
function reposInView(
  deps: FullDeps,
  tabs: readonly Tab[],
  mru: readonly number[],
  work: RecogniseOptions
) {
  const open = recentFirst(usableTabs(tabs, deps.isPrivate), mru);
  const saved = [...deps.archive.all()]
    .sort((a, b) => b.input.page.updatedAt - a.input.page.updatedAt)
    .map((e) => e.input.page.url)
    .filter((url) => !deps.isPrivate(url));
  return githubRepos(open, saved, work);
}

/** §7.17 chips: rows show `PR #482 · tags` rather than the long title. */
function withChips(results: RankedResult[], work: RecogniseOptions): RankedResult[] {
  return results.map((r) => {
    if (r.kind === 'workspace') return r;
    const page = r.kind === 'tab' ? r.tab : r.page;
    const chip = chipOf(page.url, page.title, work);
    return chip ? { ...r, work: chip } : r;
  });
}

/**
 * The palette's query, shared by `palette.query` and the omnibox: parse, then rank open tabs
 * (MRU order) ahead of the archive. One ranker for every search surface.
 */
export async function runPaletteQuery(
  deps: FullDeps,
  input: string,
  chips?: readonly string[],
  /** Meaning search's candidates: every row the filters allow, whatever the typed words. */
  anyWords = false
) {
  await deps.sites.ready();
  const work = await workOptions(deps.api);
  const [{ tags }, tabs, mruOrder, warnings, environments, workspaces, presenting] =
    await Promise.all([
      syncArchive(deps),
      deps.api.tabs.query({}),
      deps.mru.order(),
      shelfWarnings(deps),
      listEnvironments(deps.db),
      listWorkspaces(deps.db),
      readPresentingState(deps.api),
    ]);
  const visibility = createVisibilityFilter({
    isPrivate: deps.isPrivate,
    presenting,
    workspaces,
    activeTabId: await frontTabId(deps.api),
  });
  const dups = await flaggedDuplicateIds(deps.api, tabs);
  const flagged = await flaggedTabIds(deps.api, tabs);
  const query = parse(input, {
    committedChips: chips ? [...chips] : undefined,
    // Parents that exist only through their children are known too, so `#work` is whole-segment.
    knownTags: new Set(tags.flatMap((t) => [t.key, ...ancestorNames(t.key)])),
  });
  const thread = work && threadFor(deps, query, tabs, mruOrder, work);
  const github = await githubLookup(deps, work);
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const openTabsForRank = visibility.filterTabs(tabs).map((t) => ({
    id: t.id,
    windowId: t.windowId,
    index: t.index,
    url: t.url ?? '',
    title: t.title ?? '',
    pinned: t.pinned,
    suspended: t.discarded === true || t.status === 'unloaded',
    lastAccessed: t.lastAccessed,
    favIconUrl: t.favIconUrl,
    ...openedFromOf(t, byId, deps.isPrivate),
    ...(splitIdOf(t) === undefined ? {} : { split: true }),
    ...(warnings.has(t.id) ? { shelvesAt: warnings.get(t.id) } : {}),
    ...(dups.has(t.id) ? { duplicate: true } : {}),
    ...(flagged.has(t.id) ? { flagged: true } : {}),
  }));
  const results = rank({
    query: anyWords ? { ...query, terms: [] } : query,
    openTabs: openTabsForRank,
    mruOrder,
    archive: deps.archive,
    workspaces: workspaces.map((w) => ({
      id: w.id,
      name: w.name,
      tags: w.include,
      color: w.color,
    })),
    now: deps.now(),
    ...(anyWords ? {} : { limitPerGroup: 50 }),
    devOrigins: new Set(environments.map((e) => e.origin)),
    ...(work ? { work, thread } : {}),
    ...(github ? { ticketsOf: github.ticketsOf } : {}),
  });
  const visibleResults = visibility.isPresenting
    ? results.filter((r) => {
        if (r.kind === 'workspace') {
          return presenting.mode === 'only'
            ? r.workspace.id === presenting.keepId
            : !presenting.hideIds.includes(r.workspace.id);
        }
        const page = r.kind === 'tab' ? r.tab : r.page;
        const tagNames =
          r.kind === 'archive'
            ? r.tagNames
            : (deps.archive.findForUrl(page.url, work)?.input.tagNames ?? []);
        return visibility.isPageVisible({
          url: page.url,
          tabId: r.kind === 'tab' ? r.tab.id : undefined,
          tagNames,
        });
      })
    : results;
  const chipped = work ? withChips(visibleResults, work) : visibleResults;
  return { tags, tabs, query, results: github ? github.chips(chipped) : chipped };
}

function openedFromOf(
  tab: Tab,
  byId: ReadonlyMap<number, Tab>,
  isPrivate: (url: string) => boolean
): { openedFrom?: string } {
  const from = openedFrom(tab, byId, isPrivate);
  return from === undefined ? {} : { openedFrom: from };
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

const MEANING_ACTIONS = ['retry', 'cancel', 'remove', 'deleteText'] as const;
const isMeaningAction = (v: unknown): v is (typeof MEANING_ACTIONS)[number] =>
  (MEANING_ACTIONS as readonly unknown[]).includes(v);

const layoutHandlers = createLayoutHandlers<HandlerContext, FullDeps>({
  current: async (deps, ctx) => (await resolveCommandTarget(deps, ctx)).targetTab,
  badRequest: () => new BadRequest(),
});

const workspaceHandlers = createWorkspaceHandlers<HandlerContext>({
  bad: () => new BadRequest(),
  requireFullTab: requireShelfPage,
  windowOf: async (deps, ctx) => (await resolveCommandTarget(deps as FullDeps, ctx)).windowId,
});

const projectHandlers = createProjectHandlers<HandlerContext, FullDeps>({
  bad: () => new BadRequest(),
});

const aboutHandlers = createAboutHandlers<HandlerContext, FullDeps>({
  bad: () => new BadRequest(),
  current: async (deps, ctx) => (await resolveCommandTarget(deps, ctx)).targetTab,
  fromPrivate: privatelyAsked,
});

const aiHandlers = createAiHandlers<HandlerContext, FullDeps>({
  bad: () => new BadRequest(),
  requireFullTab: requireShelfPage,
  windowOf: async (deps, ctx) => (await resolveCommandTarget(deps, ctx)).windowId,
  fromPrivate: privatelyAsked,
});

const contextHandlers = createContextHandlers<HandlerContext>({
  bad: () => new BadRequest(),
  requireFullTab: requireShelfPage,
  refusePopover: (ctx) => {
    if (!ctx || ctx.popover) throw new BadRequest();
  },
  fromPrivate: (deps, ctx, url) => privatelyAsked(deps as FullDeps, ctx, url),
});

const calmHandlers = createCalmHandlers<HandlerContext>({
  requirePage: requireShelfPage,
  bad: () => new BadRequest(),
});

const tagHandlers = createTagHandlers<HandlerContext>({
  bad: () => new BadRequest(),
  requireFullTab: requireShelfPage,
  refusePopover: (ctx) => {
    if (!ctx || ctx.popover) throw new BadRequest();
  },
});

const pathsHandlers = createPathsHandlers<HandlerContext, FullDeps>({
  bad: () => new BadRequest(),
  requirePage: requireShelfPage,
  notPrivately: async (deps, ctx) => {
    if (await inPrivateWindow(deps, ctx)) throw new PrivateWindow();
  },
  runProfile: (deps, profile, tab) => runProfile(deps, profile, tab),
  tagPage: async (deps, ctx, url, title, tags) => {
    const { key } = await handlers['tags.tagPage']({ url, tags }, deps, ctx);
    // A page saved before keeps the name it has.
    await deps.db.pages
      .where('key')
      .equals(key)
      .modify((page) => {
        if (page.title === page.url) page.title = title;
      });
  },
});

const usersHandlers = createUsersHandlers<HandlerContext, FullDeps>({
  bad: () => new BadRequest(),
  missing: () => new NotFound(),
  requirePage: requireShelfPage,
  notPrivately: async (deps, ctx) => {
    if (await inPrivateWindow(deps, ctx)) throw new PrivateWindow();
  },
  view: profileView,
  runProfile: (deps, profile, tab) => runProfile(deps, profile, tab),
  front: async (deps, ctx) => (await resolveCommandTarget(deps, ctx)).targetTab,
});

const pileHandlers = createPileHandlers<HandlerContext, FullDeps>({
  bad: () => new BadRequest(),
  requirePage: requireShelfPage,
  placeOf: (ctx) => ctx?.place,
  fromPrivate: inPrivateWindow,
});

const storedHandlers = createStoredHandlers<HandlerContext, FullDeps>({
  bad: () => new BadRequest(),
  notPrivately: async (deps, ctx) => {
    if (await inPrivateWindow(deps, ctx)) throw new PrivateWindow();
  },
});

const tabsHandlers = createTabsHandlers<HandlerContext>({
  bad: () => new BadRequest(),
  requirePage: requireShelfPage,
});

const tabsEditHandlers = createTabsEditHandlers<HandlerContext>({
  bad: () => new BadRequest(),
  requirePage: requireShelfPage,
});

const githubHandlers = createGithubHandlers<HandlerContext>({
  placeOf: (ctx) => ctx?.place,
  bad: () => new BadRequest(),
  requireFullTab: requireShelfPage,
});

/** "This window" is the one a request was made in, not wherever the last web tab is. */
const inOwnWindow = (ctx: HandlerContext | undefined) => ctx && { ...ctx, ownWindow: true };

/** Saves and closes tabs, and records the ones that closed. */
async function stashRecorded(
  deps: FullDeps,
  ctx: HandlerContext | undefined,
  tabs: Tab[],
  options: Partial<Parameters<typeof stashTabs>[3]> = {}
) {
  const before = await Promise.all(tabs.map((t) => describeClosed(deps.api, t, t.index)));
  const result = await stashTabs(deps.api, deps.db, tabs, { ...deps, ...options });
  await recordStash(deps, ctx?.place, before, result);
  return result;
}

async function recordSnooze(
  deps: FullDeps,
  ctx: HandlerContext | undefined,
  created: SnoozeResult,
  groupId: number | undefined
): Promise<void> {
  if (created.status === 'snoozed') {
    const row = await deps.db.snoozes.get(created.id).catch(() => undefined);
    if (row) {
      const items = await withCopiesLeft(deps.api, row.items);
      await recordHistorySafe(deps.db, {
        id: row.id,
        kind: 'snooze.create',
        label: `Snoozed ${row.items.length} ${row.items.length === 1 ? 'tab' : 'tabs'}`,
        place: ctx?.place ?? 'dialog',
        at: row.createdAt,
        urls: row.items.map((i) => i.url),
        isPrivate: deps.isPrivate,
        parts: items.map((item, i) => ({
          id: `sn-${i}`,
          payload: {
            ...(item.left ? { left: item.left } : {}),
            snoozeId: row.id,
            url: item.url,
            title: item.title,
            windowId: row.windowId ?? 0,
            index: item.index,
            wakeAt: row.wakeAt,
            sessionId: row.sessionId,
            ...(item.pinned ? { pinned: true } : {}),
            ...(row.group && groupId !== undefined
              ? { groupId, group: { ...row.group, collapsed: false } }
              : {}),
          },
        })),
      });
    }
  }
}

const dayHandlers = createDayHandlers<FullDeps, HandlerContext>({
  bad: () => new BadRequest(),
  notPrivately: async (deps, ctx) => {
    if (await inPrivateWindow(deps, ctx)) throw new PrivateWindow();
  },
  front: async (deps, ctx) => (await resolveCommandTarget(deps, ctx)).targetTab?.id,
  openTagged: (deps, ctx, hash) => runOpenTaggedTabCommand(deps, ctx?.policyOrigin, hash),
});

const newsHandlers = createNewsHandlers<FullDeps, HandlerContext>({
  bad: () => new BadRequest(),
  call:
    (deps, { popover: _over, ...ctx }) =>
    (op, args) =>
      (handlers[op] as (a: unknown, d: FullDeps, c: HandlerContext) => Promise<never>)(args, deps, {
        ...ctx,
        place: 'page',
      }),
});

const requestHandlers = createRequestHandlers<HandlerContext, FullDeps>({
  bad: () => new BadRequest(),
  inPrivateWindow,
  resolveDeps: (deps) => ({
    ...arrangeDeps(deps),
    bulk: snapshotDeps(deps),
    openTabs: async () => (await buildTabList(deps, { includeSaved: false })).open,
  }),
  place: async (deps, ctx) => {
    const resolved = await resolveCommandTarget(deps, inOwnWindow(ctx));
    return {
      host: resolved.targetTab,
      windowId: resolved.windowId,
      protectedIds: protectedTabIds(resolved, ctx),
    };
  },
  command: (id, confirm, deps, ctx) =>
    handlers['commands.run'](
      { id, ...(confirm === undefined ? {} : { confirm }) },
      deps,
      inOwnWindow(ctx)
    ),
  commands: async (deps, ctx) =>
    (await handlers['commands.list']({ filter: '' }, deps, ctx)).commands,
  onReplaced: rekeyShelf,
  stash: async (deps, ctx, tabs, options) => {
    return summariseStash(await stashRecorded(deps, ctx, tabs, options));
  },
  snoozed: async (deps, ctx, result, groupId) => {
    await recordSnooze(deps, ctx, result, groupId);
    return summariseSnooze(result);
  },
  closed: (deps, result) => recordBulkClose(snapshotDeps(deps), result),
  mark: async (deps, ctx, what, tabs, name) => {
    const tabIds = tabs.map((t) => t.id);
    const count = `${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'}`;
    if (what === 'group-as') {
      return {
        summary: (await handlers['tabs.group']({ tabIds, title: name }, deps, ctx)).summary,
      };
    }
    if (what === 'read-later') {
      return { summary: (await handlers['reading.add']({ tabIds }, deps, ctx)).summary };
    }
    if (what === 'mute') {
      const done = await Promise.allSettled(
        tabIds.map((id) => deps.api.tabs.update(id, { muted: true }))
      );
      const failed = done.filter((d) => d.status === 'rejected').length;
      return { summary: failed ? `Muted ${tabs.length - failed} of ${count}` : `Muted ${count}` };
    }
    const pages = tabs.map((t) => ({ url: tabUrl(t), title: (t.title ?? '').slice(0, 2000) }));
    await handlers['tabs.toggleTag']({ pages, tag: name, remove: false }, deps, ctx);
    return { summary: `Added #${name} to ${count}` };
  },
});

const onboardingHandlers = createOnboardingHandlers<HandlerContext, FullDeps>({
  bad: () => new BadRequest(),
  requireFullTab: requireShelfPage,
  ownOrigin: (_deps, ctx) => ctx?.policyOrigin,
});

const importerHandlers = createImporterHandlers<HandlerContext>({
  bad: () => new BadRequest(),
  requireFullTab: requireShelfPage,
});

/** Marks a palette Undo id as Reading's. */
const READING_UNDO_PREFIX = 'reading:';

const readingHandlers = createReadingHandlers<HandlerContext, FullDeps>({
  placeOf: (ctx) => ctx?.place,
  bad: () => new BadRequest(),
  requireFullTab: requireShelfPage,
  fromPrivate: inPrivateWindow,
  open: async (deps, key) => {
    const opened = await openArchivePage(deps, key);
    return 'tabId' in opened ? opened : undefined;
  },
});

interface Sections {
  tags: TagsSettings;
  search: SearchSettings;
  look: LookSettings;
}

async function readSections(api: ChromeApi): Promise<Sections> {
  const [tags, search, look] = await Promise.all([
    readSection(api, 'tags'),
    readSection(api, 'search'),
    readLookSettings(api),
  ]);
  return { tags, search, look };
}

const handlers: Handlers = {
  ...(createPresentingHandlers<FullDeps>(() => new BadRequest()) as unknown as Pick<
    Handlers,
    keyof PresentingMessages
  >),
  ...(createWeekHandlers<FullDeps>({ bad: () => new BadRequest() }) as unknown as Pick<
    Handlers,
    keyof WeekMessages
  >),
  ...(createBeenHandlers<FullDeps, HandlerContext>({
    bad: () => new BadRequest(),
    front: async (deps, ctx) => (await resolveCommandTarget(deps, ctx)).targetTab,
  }) as unknown as Pick<Handlers, keyof BeenMessages>),
  ...(createOldHandlers<FullDeps, HandlerContext>({
    bad: () => new BadRequest(),
  }) as unknown as Pick<Handlers, keyof OldMessages>),
  ...(createQuotesHandlers<FullDeps, HandlerContext>({
    bad: () => new BadRequest(),
    gone: () => new NotFound(),
    front: async (deps, ctx) => (await resolveCommandTarget(deps, ctx)).targetTab,
  }) as unknown as Pick<Handlers, keyof QuotesMessages>),
  ...(createTrailHandlers<FullDeps, HandlerContext>({
    bad: () => new BadRequest(),
    gone: () => new NotFound(),
    front: async (deps, ctx) => (await resolveCommandTarget(deps, ctx)).targetTab,
  }) as unknown as Pick<Handlers, keyof TrailMessages>),
  ...(importerHandlers as unknown as Pick<Handlers, keyof ImporterMessages>),
  ...(onboardingHandlers as unknown as Pick<Handlers, keyof OnboardingMessages>),
  ...(readingHandlers as unknown as Pick<Handlers, keyof ReadingMessages>),
  ...(pathsHandlers as unknown as Pick<Handlers, keyof PathsMessages>),
  ...(usersHandlers as unknown as Pick<Handlers, keyof UsersMessages>),
  ...(pileHandlers as unknown as Pick<Handlers, keyof PileMessages>),
  ...createUntilHandlers<FullDeps>(() => new BadRequest()),
  ...(storedHandlers as unknown as Pick<Handlers, keyof StoredMessages>),
  ...(tabsHandlers as unknown as Pick<Handlers, keyof TabsMessages>),
  ...(tabsEditHandlers as unknown as Pick<Handlers, keyof TabsEditMessages>),
  ...(tagHandlers as unknown as Pick<Handlers, keyof TagMessages>),
  ...(calmHandlers as unknown as Pick<Handlers, keyof CalmMessages>),
  ...(githubHandlers as unknown as Pick<Handlers, keyof GithubMessages>),
  ...(requestHandlers as unknown as Pick<Handlers, keyof RequestMessages>),
  ...(aiHandlers as unknown as Pick<Handlers, keyof AiMessages>),
  ...newsHandlers,
  ...dayHandlers,
  ...(contextHandlers as unknown as Pick<Handlers, keyof ContextMessages>),
  ...(workspaceHandlers as unknown as Pick<Handlers, keyof WorkspaceMessages>),
  ...(aboutHandlers as unknown as Pick<Handlers, keyof AboutMessages>),
  ...(projectHandlers as unknown as Pick<Handlers, keyof ProjectMessages>),
  ...(createPickupHandlers<FullDeps, HandlerContext>(() => new BadRequest()) as unknown as Pick<
    Handlers,
    keyof PickupMessages
  >),
  ...(layoutHandlers as unknown as Pick<Handlers, keyof LayoutMessages>),
  async 'meaning.query'(raw, deps) {
    const args = raw as Partial<MessageMap['meaning.query']['args']> | null;
    if (!args || !isString(args.input) || args.input.length > MAX_INPUT) throw new BadRequest();
    if (args.chips !== undefined && !isStringArray(args.chips, 20, 200)) throw new BadRequest();
    const none = { results: [], terms: [] };
    if (args.input.startsWith('>') || args.input.startsWith('!')) return none;
    if (!(await deps.meaning?.active())) return none;
    const { query, results } = await runPaletteQuery(deps, args.input, args.chips, true);
    const words = query.terms.join(' ');
    if (query.mode === 'workspaces' || words.length < 3) return none;
    const matches = (await deps.meaning?.similar(words)) ?? [];
    return { results: meaningRows(results, matches), terms: query.terms };
  },

  async 'meaning.status'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return (await deps.meaning?.status()) ?? null;
  },

  async 'meaning.set'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      Object.entries(raw).some(
        ([k, v]) => (k !== 'enabled' && k !== 'indexAll') || typeof v !== 'boolean'
      )
    ) {
      throw new BadRequest();
    }
    return (await deps.meaning?.set(raw as MessageMap['meaning.set']['args'])) ?? null;
  },

  async 'meaning.model'(raw, deps, ctx) {
    requireShelfPage(ctx);
    const action = isPlainObject(raw) ? raw.action : undefined;
    if (!isMeaningAction(action)) throw new BadRequest();
    return (await deps.meaning?.[action]()) ?? null;
  },

  async 'palette.query'(raw, deps, ctx) {
    const args = raw as Partial<MessageMap['palette.query']['args']> | null;
    if (!args || !isString(args.input) || args.input.length > MAX_INPUT) throw new BadRequest();
    if (args.chips !== undefined && !isStringArray(args.chips, 20, 200)) throw new BadRequest();
    const { tags, tabs, query, results } = await runPaletteQuery(deps, args.input, args.chips);
    const tagColors = effectiveColors(tags);
    const now = deps.now();
    // Opening the palette on a pull request asks GitHub about that one. Not awaited: the answer
    // shows on the next keystroke, and the palette never waits for the network.
    if (args.input === '' && deps.github) void touchCurrent(deps, ctx);
    if (!ctx?.popover) {
      const popup = ctx?.pathname === '/popup.html' ? await popupTagContext(deps) : undefined;
      return { query, results, tagColors, ...(popup ? { popoverContext: popup } : {}), now };
    }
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
              tagNames:
                deps.archive.findForUrl(hostTab.url, await workCollapseOptions(deps.api))?.input
                  .tagNames ?? [],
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

  async 'stash.tabs'(raw, deps, ctx) {
    const args = raw as { tabIds?: unknown; exact?: unknown } | null;
    if (
      !Array.isArray(args?.tabIds) ||
      (args.exact !== undefined && typeof args.exact !== 'boolean') ||
      args.tabIds.length === 0 ||
      args.tabIds.length > 5000 ||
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
    const unit = args.exact === true ? tabs : await withPartners(deps.api, tabs);
    const sharedForStash = await sharedGroupIdsOrUnknown(deps.api);
    const eligibleIds = new Set(
      unit
        .filter((t) => {
          const u = t.url || t.pendingUrl || '';
          return (
            !t.pinned &&
            !t.incognito &&
            isHttpUrl(u) &&
            !deps.isPrivate(u) &&
            (sharedForStash === undefined
              ? t.groupId === undefined || t.groupId === TAB_GROUP_ID_NONE
              : !inSharedGroup(t, sharedForStash))
          );
        })
        .map((t) => t.id)
    );
    const before = await Promise.all(unit.map((t) => describeClosed(deps.api, t, t.index)));
    const fallbackIds = await ensureLastWindowTab(deps.api, eligibleIds);
    const result = await stashTabs(deps.api, deps.db, unit, deps);
    if (result.stashed === 0 && fallbackIds.length > 0) {
      for (const fid of fallbackIds) await removeTab(deps.api, fid).catch(() => undefined);
    }
    const combined = { ...result, alreadyClosed: result.alreadyClosed + missingBeforeLock };
    await recordStash(deps, ctx?.place, before, combined);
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
      const work = await workCollapseOptions(deps.api);
      let had: readonly string[] = [];
      const page = await tagPage(deps.db, { url: args.url, title: args.title }, args.tags, {
        now: deps.now,
        typed: true,
        work,
        onExisting: (was) => {
          had = was.tagIds;
        },
      });
      // `#tags` in titles (a no-op unless that setting is on). A failure here must not undo the tagging.
      await syncTitlesForPages(deps, [page.key]).catch(() => undefined);
      const tags = await deps.db.tags.bulkGet(page.tagIds);
      const tagNames = tags.flatMap((t) => (t ? [t.name] : []));
      const added = tags.flatMap((t) => (t && !had.includes(t.id) ? [t] : []));
      await recordTagged(deps, ctx?.place, page, added);
      return { key: page.key, tags: tagNames };
    } catch (e) {
      if (e instanceof Error && e.name === 'InvalidTagNameError') throw new BadRequest();
      throw e;
    }
  },

  async 'tags.suggest'(raw, deps) {
    const args = raw as Partial<MessageMap['tags.suggest']['args']> | null;
    if (!isString(args?.prefix) || args.prefix.length > MAX_TAG_LENGTH) throw new BadRequest();
    const limit = args.limit ?? 8;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new BadRequest();
    await deps.sites.ready();
    const found = await suggestTags(deps.db, args.prefix, limit, deps.isPrivate);
    const colors = effectiveColors(await deps.db.tags.toArray());
    return found.map(({ tag, count }) => ({ name: tag.name, color: colors[tag.name]!, count }));
  },

  async 'tags.suggestForPage'(raw, deps) {
    const args = raw as Partial<MessageMap['tags.suggestForPage']['args']> | null;
    if (!isPlainObject(args) || !isHttpUrl(args.url)) throw new BadRequest();
    const limit = args.limit ?? 5;
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new BadRequest();
    // Never for a private page. Where a site rule gives static default tags they replace the
    // heuristic; the §7.17 auto-tags do not — they are computed for every provider page, so
    // letting them suppress would switch the heuristic off everywhere it matters (review #6).
    if (deps.isPrivate(args.url)) return [];
    await deps.sites.ready();
    if ((deps.sites.resolve(args.url).fields.defaultTags ?? []).length > 0) return [];
    if (!(await readSection(deps.api, 'tags')).domainSuggestions) return [];
    // The page's own tags, unioned across its identity keys (§7.17): a `/files` tab is the
    // PR whose base page carries the tags, and either record may hold tags the other lacks
    // (review R2) — all of them count as the page's own, none come back as suggestions.
    const collapse = await workCollapseOptions(deps.api);
    const matchKey = matchKeyOf(args.url, collapse);
    const [byIdentity, byMatch] = await Promise.all([
      Promise.all(pageIdentityKeys(args.url, collapse).map((k) => deps.db.pages.get(k))),
      matchKey !== undefined
        ? deps.db.pages.where('matchKey').equals(matchKey).toArray()
        : Promise.resolve([]),
    ]);
    const ownPages = [...byIdentity.filter((p) => p !== undefined), ...byMatch];
    const ownTagIds = [...new Set(ownPages.flatMap((p) => p.tagIds))];
    const suggested = await suggestTagsForUrl(deps.db, args.url, ownTagIds, limit, deps.isPrivate);
    const colors = effectiveColors(await deps.db.tags.toArray());
    const found = suggested.map(({ tag, count, scope }) => ({
      name: tag.name,
      color: colors[tag.name]!,
      count,
      scope,
    }));
    const { dropTags } = await learnedRuleFor(deps.db, args.url, deps.isPrivate);
    return found.filter((t) => !dropTags.some((d) => sameTag(d, t.name)));
  },

  async 'full.open'(raw, deps, ctx) {
    if (!isPlainObject(raw) || Object.keys(raw).length !== 1 || !isFullSpot(raw.spot)) {
      throw new BadRequest();
    }
    await runOpenTaggedTabCommand(deps, ctx?.policyOrigin, fullHash(raw.spot));
    return { opened: true };
  },

  async 'history.list'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw)) throw new BadRequest();
    const limit =
      raw.limit === undefined
        ? 50
        : typeof raw.limit === 'number' &&
            Number.isInteger(raw.limit) &&
            raw.limit > 0 &&
            raw.limit <= 200
          ? raw.limit
          : undefined;
    if (limit === undefined) throw new BadRequest();
    await deps.sites.ready();
    const rows = await listHistory(deps.db, ctx!.place!, deps.now(), limit, deps.isPrivate);
    const gone = await cannotUndo(deps.api, rows);
    return {
      entries: rows.map((r) => ({
        ...shownRow(r),
        ...(gone.has(r.id) ? { gone: true as const } : {}),
      })),
    };
  },

  async 'history.clear'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    const cleared = await clearHistory(deps.db, deps.locks, ctx!.place!);
    await deps.locks.request(STORED_LOCK, () => dropKept(deps.api, deps.db));
    return { cleared };
  },
  async 'history.undo'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || !isString(raw.id) || raw.id.length === 0 || raw.id.length > 200) {
      throw new BadRequest();
    }
    await deps.sites.ready();
    if (await inPrivateWindow(deps, ctx)) throw new PrivateWindow();
    return undoHistoryStep(
      {
        db: deps.db,
        locks: deps.locks,
        now: deps.now,
        adapters: createHistoryAdapters(deps),
        isPrivate: deps.isPrivate,
      },
      raw.id,
      ctx!.place!
    );
  },

  async 'history.redo'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || !isString(raw.id) || raw.id.length === 0 || raw.id.length > 200) {
      throw new BadRequest();
    }
    await deps.sites.ready();
    if (await inPrivateWindow(deps, ctx)) throw new PrivateWindow();
    return redoHistoryStep(
      {
        db: deps.db,
        locks: deps.locks,
        now: deps.now,
        adapters: createHistoryAdapters(deps),
        isPrivate: deps.isPrivate,
      },
      raw.id,
      ctx!.place!
    );
  },

  async 'sites.list'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    await deps.sites.ready();
    const visible =
      ctx?.place === 'dialog'
        ? deps.sites.rules().filter((r) => r.private !== true)
        : deps.sites.rules();
    const visibleIds = new Set(visible.map((r) => r.id));
    const rules = await Promise.all(
      visible.map(async (r) => ({ ...r, description: await deps.sites.getNote(r.id) }))
    );
    return {
      rules,
      localOnly:
        ctx?.place === 'dialog'
          ? [...deps.sites.localOnly()].filter((id) => visibleIds.has(id))
          : [...deps.sites.localOnly()],
      syncOk: deps.sites.syncOk(),
      invalid: ctx?.place === 'dialog' ? 0 : deps.sites.invalid(),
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
    if (await inPrivateWindow(deps, ctx)) throw new PrivateWindow();
    if (ctx?.place === 'dialog') {
      const incoming = raw.rule as Record<string, unknown> | null | undefined;
      if (incoming && typeof incoming === 'object' && incoming.private !== undefined) {
        throw new BadRequest();
      }
      if (
        raw.id !== undefined &&
        deps.sites.rules().some((r) => r.id === raw.id && r.private !== undefined)
      ) {
        throw new BadRequest();
      }
    }
    const beforeRule = deps.sites.rules().find((r) => r.id === raw.id);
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
    if (saved.rule.private !== undefined || beforeRule?.private !== undefined) {
      await recordPrivateRule(deps, saved.rule, beforeRule);
    }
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
    if (await inPrivateWindow(deps, ctx)) throw new PrivateWindow();
    if (
      ctx?.place === 'dialog' &&
      deps.sites.rules().some((r) => r.id === raw.id && r.private !== undefined)
    ) {
      throw new BadRequest();
    }
    const existingRule = deps.sites.rules().find((r) => r.id === raw.id);
    const existingNote = existingRule ? await deps.sites.getNote(raw.id) : '';
    const deleted = await deps.sites.remove(raw.id);
    if (deleted && existingRule) {
      const isPrivateRule = existingRule.private !== undefined;
      await recordHistorySafe(deps.db, {
        kind: isPrivateRule ? 'sites.private' : 'sites.delete',
        label: isPrivateRule
          ? 'Updated a private site rule'
          : `Deleted site rule ${existingRule.pattern}`,
        place: isPrivateRule ? 'page' : (ctx?.place ?? 'dialog'),
        at: deps.now(),
        parts: [
          isPrivateRule
            ? {
                id: 'sr-0',
                payload: {
                  ruleId: existingRule.id,
                  deleted: true,
                  beforeRule: existingRule,
                  afterRule: existingRule,
                  description: existingNote,
                  others: otherRules(deps, existingRule),
                },
              }
            : {
                id: 'sr-0',
                payload: {
                  rule: existingRule,
                  description: existingNote,
                  others: otherRules(deps, existingRule),
                },
              },
        ],
      });
    }
    return { deleted };
  },

  async 'sites.resolve'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || !isHttpUrl(raw.url) || Object.keys(raw).length !== 1) {
      throw new BadRequest();
    }
    await deps.sites.ready();
    const { settings } = await readDuplicateSettings(deps.api);
    if (ctx?.place === 'dialog') {
      const visibleRules = deps.sites.rules().filter((rule) => rule.private !== true);
      const r = resolveSiteRules(raw.url, visibleRules, { duplicates: settings });
      return {
        fields: { ...r.fields, private: false },
        sources: { ...r.sources, private: null },
        matched: r.matched.map((m) => ({
          id: m.id,
          pattern: m.pattern,
          ...(m.name === undefined ? {} : { name: m.name }),
        })),
        private: false,
      };
    }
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
    await deps.sites.ready();
    const check = validateSitePattern(raw.pattern);
    if (!check.ok) return { ok: false, error: check.error, count: 0 };
    const matcher = compileSitePattern(raw.pattern);
    const tabs = await deps.api.tabs.query({});
    return {
      ok: true,
      count: tabs.filter(
        (t) =>
          t.url !== undefined &&
          !(ctx?.place === 'dialog' && deps.isPrivate(t.url)) &&
          matcher.test(t.url)
      ).length,
    };
  },

  async 'sites.markPrivate'(raw, deps, ctx) {
    // Allowed from the palette: it can only ADD privacy for the host of a real http(s) URL.
    // No length limit: a long address must not stop its site being marked private.
    if (!isPlainObject(raw) || !isString(raw.url) || webScheme(raw.url) !== true) {
      throw new BadRequest();
    }
    if (Object.keys(raw).length !== 1) throw new BadRequest();
    // The rule would keep the host's name.
    await refusePrivate(deps, ctx, raw.url);
    await deps.sites.ready();
    const rulesBefore = deps.sites.rules();
    const saved = await markHostPrivate(deps, raw.url);
    if (!saved) throw new BadRequest();
    const beforeRule = rulesBefore.find((r) => r.id === saved.rule.id);
    await recordPrivateRule(deps, saved.rule, beforeRule);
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
    const args = raw as { url?: unknown; title?: unknown } | null;
    if (
      !isPlainObject(args) ||
      Object.keys(args).some((k) => k !== 'url' && k !== 'title') ||
      !isHttpUrl(args.url) ||
      (args.title !== undefined && (!isString(args.title) || args.title.length > 2000))
    ) {
      throw new BadRequest();
    }
    if (deps.isPrivate(args.url)) return { tags: [] };
    const title = typeof args.title === 'string' ? args.title : undefined;
    const rules = await learnedRuleFor(deps.db, args.url, deps.isPrivate);
    return { tags: applyTagRules(await deps.defaultTagsFor(args.url, title), rules) };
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
      now: deps.now,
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
        ? {
            site: siteOf(targetTab.url || targetTab.pendingUrl),
            children: (await childTabs(deps, targetTab)).length,
            home: homeTarget(targetTab, deps.sites.rules()) !== undefined,
            split: splitIdOf(targetTab) !== undefined,
          }
        : undefined;
    const devices = (await hasSessions(deps.api))
      ? await listDeviceTabs(deps.api, deps.isPrivate)
      : undefined;
    const workspaces = await listWorkspaces(deps.db);
    await deps.sites.ready();
    const developer = await developerCommands(deps, targetTab, raw.filter);
    const commands = listCommands(
      {
        activeGroup,
        hostTab,
        stashedGroups,
        workspaces,
        ...(targetTab ? { layout: { canSwap: await canSwap(deps.api, targetTab) } } : {}),
        dev: developer.dev,
        ...(developer.github ? { github: developer.github } : {}),
        ...(devices ? { devices } : {}),
      },
      raw.filter
    );
    return { commands: [...developer.open, ...commands] };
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
    if (raw.add !== undefined && typeof raw.add !== 'boolean') throw new BadRequest();
    const resolved = await resolveCommandTarget(deps, ctx);
    if (
      SAVING_COMMANDS.has(raw.id) &&
      (resolved.targetTab?.incognito || (await inPrivateWindow(deps, ctx)))
    ) {
      return { summary: PRIVATE_WINDOW_MESSAGE };
    }
    const deviceTab = parseOpenDeviceId(raw.id);
    if (deviceTab !== null) {
      return openDeviceTab(deps.api, deps.isPrivate, deviceTab, resolved.windowId);
    }
    const thread = parseOpenThreadId(raw.id);
    if (thread !== null) {
      return runOpenThread(
        deps,
        thread,
        resolved.windowId,
        raw.confirm,
        raw.add === true,
        ctx?.place
      );
    }
    const review = parseOpenReviewId(raw.id);
    if (review !== null) {
      if (await inPrivateWindow(deps, ctx)) return { summary: PRIVATE_WINDOW_MESSAGE };
      await deps.sites.ready();
      return runOpenReview(deps, await workOptions(deps.api), review);
    }
    const restoreGroupUuid = parseRestoreGroupId(raw.id);
    if (restoreGroupUuid !== null) {
      return runRestoreGroupCommand(deps, restoreGroupUuid, resolved.windowId);
    }
    const workspaceId = parseOpenWorkspaceId(raw.id);
    if (workspaceId) {
      const r = await openRecorded(deps, ctx?.place, workspaceId, {
        windowId: resolved.windowId,
        confirm: raw.confirm,
      });
      if (r.status === 'confirm') {
        return { summary: r.summary, confirm: { token: r.token, prompt: r.summary } };
      }
      return {
        summary: r.summary,
        closeSurface: r.status === 'opened' || r.status === 'jumped',
      };
    }
    return runStaticCommand(raw.id, deps, resolved, ctx, raw.confirm);
  },

  async 'dev.list'(raw, deps, ctx) {
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).some((k) => k !== 'filter') ||
      !isString(raw.filter) ||
      raw.filter.length > MAX_COMMAND_FILTER
    ) {
      throw new BadRequest();
    }
    const [environments, presets, profiles] = await Promise.all([
      listEnvironments(deps.db),
      listPresets(deps.db),
      // The in-page popover sits on a web page: it gets no profiles.
      ctx?.popover ? [] : listProfiles(deps.db),
    ]);
    // Like saved paths: the dialog sits on a web page, so it never names a private site.
    const shownAddresses = ctx?.popover
      ? environments.filter((e) => !deps.isPrivate(e.origin))
      : environments;
    // Once addresses have sites, those of the page in front come first (all stay listed).
    const page = environments.some((e) => e.site !== undefined)
      ? (await resolveCommandTarget(deps, ctx)).targetTab
      : undefined;
    // Kind order (environment, preset, profile), creation order inside each kind. A typed
    // filter ranks a name prefix above a substring match, like `commands.list` does.
    const items = [
      ...byRelevance(shownAddresses, page?.pendingUrl || page?.url || '').map((e) => ({
        kind: 'environment' as const,
        id: e.id,
        name: e.label,
        detail: e.origin,
      })),
      ...presets.map((p) => ({
        kind: 'preset' as const,
        id: p.id,
        name: p.name,
        detail: new URLSearchParams(p.params).toString(),
      })),
      ...profiles.map((p) => ({
        kind: 'profile' as const,
        id: p.id,
        name: p.name,
        detail: p.port === undefined ? p.pattern : `${p.pattern} (port ${p.port})`,
        origin: profileOrigin(p.pattern),
        cookies: (p.cookies?.length ?? 0) > 0,
      })),
    ];
    const needle = fold(raw.filter).trim();
    if (needle.length === 0) return { items };
    const pr = await pullRequestItem(deps, needle);
    const ranked = items
      .map((item, index) => ({
        item,
        index,
        rank: fold(item.name).startsWith(needle) ? 0 : fold(item.name).includes(needle) ? 1 : 2,
      }))
      .filter((entry) => entry.rank < 2)
      .sort((a, b) => a.rank - b.rank || a.index - b.index);
    return { items: [...pr, ...ranked.map((entry) => entry.item)] };
  },

  async 'dev.run'(raw, deps, ctx) {
    const kind = (raw as { kind?: unknown } | null)?.kind;
    const id = (raw as { id?: unknown } | null)?.id;
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).some((k) => k !== 'kind' && k !== 'id') ||
      (kind !== 'environment' && kind !== 'preset' && kind !== 'profile' && kind !== 'pr') ||
      !isString(id) ||
      id.length === 0 ||
      id.length > 200
    ) {
      throw new BadRequest();
    }
    // The target tab comes from the SENDER (popover host, popup active tab, full-tab MRU);
    // the client never names a tab id (§7.16 sender checks).
    const { targetTab } = await resolveCommandTarget(deps, ctx);
    if (kind === 'pr' && targetTab?.incognito !== true) return runPullRequest(deps, id);
    if (!targetTab) throw new NotFound();
    if (targetTab.incognito === true) {
      return { summary: PRIVATE_DEV, outcome: 'refused' as const };
    }
    if (kind === 'profile' && ctx?.popover) {
      return {
        summary: 'Profiles cannot be applied from the in-page palette. Use the toolbar popup.',
        outcome: 'refused' as const,
      };
    }
    // A navigation in flight owns the tab: `pendingUrl` is the URL the tab is going to,
    // while `url` still holds the previous page until the load commits.
    const pageUrl = targetTab.pendingUrl || targetTab.url || '';

    // Navigating a tab shows its new address (a preset's values, a local server) to the group.
    if (kind !== 'profile') {
      const shared = await sharedGroupIdsOrUnknown(deps.api, targetTab.windowId);
      if (shared === undefined || inSharedGroup(targetTab, shared)) {
        return {
          summary:
            shared === undefined
              ? 'Could not check the tab groups, so the tab was not changed.'
              : 'This tab is in a shared tab group, where others would see its new address. Move it out of the group first.',
          outcome: 'refused' as const,
        };
      }
    }

    if (kind === 'environment') {
      const environment = await deps.db.devEnvironments.get(id);
      if (!environment) throw new NotFound();
      let next: string;
      try {
        next = swapOrigin(pageUrl, environment.origin);
      } catch (e) {
        if (e instanceof DevInputError) return { summary: e.message, outcome: 'refused' as const };
        throw e;
      }
      await deps.api.tabs.update(targetTab.id, { url: next });
      return {
        summary: `Switched to ${environment.label} (${environment.origin})`,
        outcome: 'switched' as const,
      };
    }

    if (kind === 'preset') {
      const preset = await deps.db.queryPresets.get(id);
      if (!preset) throw new NotFound();
      let toggled: { url: string; applied: boolean };
      try {
        await deps.sites.ready();
        toggled = await toggleRemembered(deps.api, preset, pageUrl, deps.isPrivate);
      } catch (e) {
        if (e instanceof DevInputError) return { summary: e.message, outcome: 'refused' as const };
        throw e;
      }
      await deps.api.tabs.update(targetTab.id, { url: toggled.url });
      return {
        summary: `${preset.name} ${toggled.applied ? 'on' : 'off'}`,
        outcome: (toggled.applied ? 'on' : 'off') as 'on' | 'off',
      };
    }

    const profile = await deps.db.authProfiles.get(id);
    if (!profile) throw new NotFound();
    return runProfile(deps, profile, targetTab);
  },

  async 'dev.compare'(raw, deps, ctx) {
    const id = (raw as { id?: unknown } | null)?.id;
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).some((k) => k !== 'id') ||
      !isString(id) ||
      id.length === 0 ||
      id.length > 200
    ) {
      throw new BadRequest();
    }
    const environment = await deps.db.devEnvironments.get(id);
    if (!environment) throw new NotFound();
    const { targetTab } = await resolveCommandTarget(deps, ctx);
    if (!targetTab) throw new NotFound();
    if (targetTab.incognito === true) return { summary: PRIVATE_DEV, mode: 'refused' as const };
    try {
      const result = await compareEnvironments(deps.api, {
        tab: targetTab,
        targetOrigin: environment.origin,
      });
      const how = {
        split: 'side by side',
        tiled: 'in tiled windows',
        window: 'in a new window (Chrome would not tile it here)',
      }[result.mode];
      return {
        summary: `Comparing with ${environment.label} ${how}`,
        mode: result.mode,
      };
    } catch (e) {
      if (e instanceof DevInputError) return { summary: e.message, mode: 'refused' as const };
      throw e;
    }
  },

  async 'dev.profiles.save'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).some(
        (k) =>
          !['id', 'name', 'pattern', 'port', 'localStorage', 'cookies', 'about', 'auto'].includes(k)
      ) ||
      !isString(raw.name) ||
      raw.name.length === 0 ||
      raw.name.length > 200 ||
      !isString(raw.pattern) ||
      raw.pattern.length === 0 ||
      raw.pattern.length > 500 ||
      (raw.id !== undefined && (!isString(raw.id) || raw.id.length === 0 || raw.id.length > 200)) ||
      (raw.localStorage !== undefined &&
        (!isPlainObject(raw.localStorage) || Array.isArray(raw.localStorage))) ||
      (raw.cookies !== undefined && !Array.isArray(raw.cookies)) ||
      (raw.about !== undefined && !isString(raw.about)) ||
      (raw.auto !== undefined && typeof raw.auto !== 'boolean')
    ) {
      throw new BadRequest();
    }
    try {
      const before = raw.id === undefined ? undefined : await deps.db.authProfiles.get(raw.id);
      const profile = await saveProfile(
        deps.db,
        {
          ...(raw.id === undefined ? {} : { id: raw.id }),
          name: raw.name,
          pattern: raw.pattern,
          ...(raw.port === undefined ? {} : { port: raw.port as number }),
          ...(raw.localStorage === undefined
            ? {}
            : { localStorage: raw.localStorage as Record<string, string | null> }),
          ...(raw.cookies === undefined ? {} : { cookies: raw.cookies as CookieInput[] }),
          ...(raw.about === undefined ? {} : { about: raw.about as string }),
          ...(raw.auto === undefined ? {} : { auto: raw.auto as boolean }),
        },
        deps.now
      );
      await recordHistorySafe(deps.db, {
        kind: 'dev.profile',
        label: before ? `Updated test user "${profile.name}"` : `Added test user "${profile.name}"`,
        place: 'popup',
        at: deps.now(),
        parts: [{ id: 'dp-0', payload: { ...(before ? { before } : {}), after: profile } }],
      });
      return { profile: profileView(profile) };
    } catch (e) {
      if (e instanceof DevInputError) return { error: e.message };
      throw e;
    }
  },

  async 'dev.profiles.get'(raw, deps, ctx) {
    requireShelfPage(ctx);
    const profile = await deps.db.authProfiles.get(parseDevId(raw));
    if (!profile) throw new NotFound();
    return { profile: profileView(profile) };
  },

  async 'dev.profiles.reveal'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).some((k) => !['id', 'kind', 'key'].includes(k)) ||
      !isString(raw.id) ||
      (raw.kind !== 'localStorage' && raw.kind !== 'cookie') ||
      !isString(raw.key)
    ) {
      throw new BadRequest();
    }
    const profile = await deps.db.authProfiles.get(raw.id);
    const key = raw.key;
    const stored = profile?.localStorage ?? {};
    const value =
      raw.kind === 'cookie'
        ? profile?.cookies?.find((c) => c.name === key)?.value
        : Object.hasOwn(stored, key)
          ? stored[key]
          : undefined;
    if (value === undefined) throw new NotFound();
    return { value };
  },

  async 'dev.profiles.delete'(raw, deps, ctx) {
    requireShelfPage(ctx);
    const id = parseDevId(raw);
    const before = await deps.db.authProfiles.get(id);
    const deleted = await deleteProfile(deps.db, id);
    if (deleted && before) {
      await recordHistorySafe(deps.db, {
        kind: 'dev.profile',
        label: `Deleted test user "${before.name}"`,
        place: 'popup',
        at: deps.now(),
        parts: [{ id: 'dp-0', payload: { before } }],
      });
    }
    return { deleted };
  },

  async 'dev.environments.save'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).some((k) => !['id', 'label', 'origin', 'site'].includes(k)) ||
      (raw.site !== undefined && (!isString(raw.site) || raw.site.length > 300)) ||
      !isOptionalId(raw.id) ||
      !isString(raw.label) ||
      raw.label.length > 200 ||
      !isString(raw.origin) ||
      raw.origin.length > 500
    ) {
      throw new BadRequest();
    }
    try {
      const input = {
        id: raw.id as string | undefined,
        label: raw.label,
        origin: raw.origin,
        ...(raw.site === undefined ? {} : { site: raw.site as string }),
      };
      return { environment: await saveEnvironment(deps.db, input, deps.now) };
    } catch (e) {
      if (e instanceof DevInputError) return { error: e.message };
      throw e;
    }
  },

  async 'dev.environments.delete'(raw, deps, ctx) {
    requireShelfPage(ctx);
    return { deleted: await deleteEnvironment(deps.db, parseDevId(raw)) };
  },

  async 'dev.presets.save'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).some((k) => k !== 'id' && k !== 'name' && k !== 'params') ||
      !isOptionalId(raw.id) ||
      !isString(raw.name) ||
      raw.name.length > 200 ||
      !isPlainObject(raw.params)
    ) {
      throw new BadRequest();
    }
    try {
      const input = {
        id: raw.id as string | undefined,
        name: raw.name,
        params: raw.params as Record<string, string>,
      };
      const preset = await savePreset(deps.db, input, deps.now);
      // The remembered query belongs to the preset as it was: an edit forgets it, as delete does.
      if (input.id !== undefined) {
        await deps.api.storage.session.remove(presetMemoryKey(preset.id));
      }
      return { preset };
    } catch (e) {
      if (e instanceof DevInputError) return { error: e.message };
      throw e;
    }
  },

  async 'dev.presets.delete'(raw, deps, ctx) {
    requireShelfPage(ctx);
    const id = parseDevId(raw);
    const deleted = await deletePreset(deps.db, id);
    await deps.api.storage.session.remove(presetMemoryKey(id));
    return { deleted };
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
    if (!isPlainObject(raw)) throw new BadRequest();
    if (Object.keys(raw).some((k) => !['tabIds', 'scope', 'wakeAt', 'until'].includes(k)))
      throw new BadRequest();
    const { tabIds, scope } = raw;
    if ((raw.wakeAt === undefined) === (raw.until === undefined)) throw new BadRequest();
    const until = raw.until === undefined ? undefined : await parseUntil(deps.db, raw.until);
    if (raw.until !== undefined && !until) throw new BadRequest();
    const wakeAt = until ? deps.now() + UNTIL_LIMIT_MS : raw.wakeAt;
    if (typeof wakeAt !== 'number' || !validWakeAt(wakeAt, deps.now())) throw new BadRequest();
    if ((tabIds === undefined) === (scope === undefined)) throw new BadRequest();
    let request: SnoozeRequest;
    let snoozeFallbacks: number[] = [];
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
      const sharedForSnooze = await sharedGroupIdsOrUnknown(deps.api);
      const snoozeEligibleIds = new Set(
        named
          .filter((t): t is Tab => {
            if (!t || t.pinned || t.incognito) return false;
            const u = t.url || t.pendingUrl || '';
            return (
              isHttpUrl(u) &&
              !deps.isPrivate(u) &&
              (sharedForSnooze === undefined
                ? t.groupId === undefined || t.groupId === TAB_GROUP_ID_NONE
                : !inSharedGroup(t, sharedForSnooze))
            );
          })
          .map((t) => t.id)
      );
      snoozeFallbacks = await ensureLastWindowTab(deps.api, snoozeEligibleIds);
      request = { tabIds, wakeAt, until };
    } else {
      if (scope !== 'tab' && scope !== 'group') throw new BadRequest();
      const resolved = await resolveCommandTarget(deps, ctx);
      const tab = resolved.targetTab;
      if (!tab) return snoozeReply({ status: 'refused', error: 'No tab to snooze.' });
      if (tab.incognito) {
        return snoozeReply({ status: 'refused', error: PRIVATE_WINDOW_MESSAGE });
      }
      if (scope === 'tab') request = { tabIds: [tab.id], wakeAt, until };
      else if (tab.groupId === undefined || tab.groupId === TAB_GROUP_ID_NONE) {
        return snoozeReply({ status: 'refused', error: 'This tab is not in a tab group.' });
      } else request = { groupId: tab.groupId, wakeAt, until };
    }
    const created = await createSnooze(deps, request);
    if (created.status !== 'snoozed' && snoozeFallbacks.length > 0) {
      for (const fid of snoozeFallbacks) await removeTab(deps.api, fid).catch(() => undefined);
    }
    await recordSnooze(deps, ctx, created, 'groupId' in request ? request.groupId : undefined);
    if (until && created.status === 'snoozed') {
      // What is stored may be half an hour old: it may have happened already.
      if (until.kind === 'pr') void deps.github?.refresh([until.url]).catch(() => undefined);
      return { summary: await saidUntil(deps.db, until, created), result: created };
    }
    return snoozeReply(created);
  },

  async 'snooze.list'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    await deps.sites.ready();
    const [rows, names] = await Promise.all([listSnoozes(deps.db), spaceNames(deps.db)]);
    return {
      snoozes: rows.flatMap((r) => {
        const items = r.items
          .filter((i) => !deps.isPrivate(i.url))
          .map((i) => ({ url: i.url, title: i.title }));
        if (items.length === 0) return [];
        const until = r.happened ? undefined : untilText(r.until, names);
        return [
          {
            id: r.id,
            wakeAt: r.wakeAt,
            ...(until ? { until } : {}),
            createdAt: r.createdAt,
            ...(r.group ? { group: r.group } : {}),
            ...(r.status === 'failed' ? { failed: true } : {}),
            items,
          },
        ];
      }),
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

  async 'tabs.bulkUndo'(raw, deps, ctx) {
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
    if (raw.id.startsWith(READING_UNDO_PREFIX)) {
      const r = await runReadingUndo(deps, raw.id.slice(READING_UNDO_PREFIX.length));
      return { summary: r.summary, restored: 0 };
    }
    const bridged = await bridgeLegacyUndo(deps, raw.id, ctx?.place ?? 'dialog', async () => {
      const reply = await runBulkUndo(snapshotDeps(deps), raw.id as string);
      const tidied = await undoTidyStash(deps, raw.id as string);
      const summary = tidied.said ? `${reply.summary} · ${tidied.said}` : reply.summary;
      return {
        expired: reply.summary.startsWith('Undo is no longer available'),
        summary,
        restored: reply.restored,
        left: reply.failed + tidied.left,
      };
    });
    return { summary: bridged.summary, restored: bridged.restored };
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
    // Lightening just went off: access nothing else uses goes back.
    if (patch.lowPower?.lightenPages === false) await releaseAllSites(deps);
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
    return recordShelved(deps, ctx?.place, 'idle tab', (onShelved) =>
      deps.performance.flagAction(raw.action as FlagAction, onShelved)
    );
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
    const { value: result, step } = await stepLeftBy(deps, () => sweepRecorded(deps, ctx));
    return { summary: summariseSweep(result), result, ...(step ? { step } : {}) };
  },

  async 'shelf.keep'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      Object.keys(raw).length !== 2 ||
      !isTabId(raw.tabId) ||
      typeof raw.on !== 'boolean'
    ) {
      throw new BadRequest();
    }
    const tab = await deps.api.tabs.get(raw.tabId as number).catch(() => undefined);
    if (!tab || tab.incognito) return { kept: false };
    await deps.mru.keep(tab, raw.on);
    return { kept: raw.on };
  },

  async 'shelf.shelve'(raw, deps, ctx) {
    requireShelfPage(ctx);
    const args = raw as { tabId?: unknown } | null;
    if (!args || !isTabId(args.tabId) || Object.keys(args).length !== 1) throw new BadRequest();
    const tabId = args.tabId;
    const result = await recordShelved(deps, ctx?.place, 'tab', (onShelved) =>
      shelveOneTab({ ...deps, onShelved }, tabId)
    );
    return { summary: summariseShelveOne(result), result };
  },

  async 'shelf.undo'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw)) throw new BadRequest();
    const { id, ids } = raw;
    if (id !== undefined && (!isString(id) || id.length === 0 || id.length > 200)) {
      throw new BadRequest();
    }
    if (ids !== undefined) {
      if (id !== undefined || !Array.isArray(ids) || ids.length === 0 || ids.length > 2) {
        throw new BadRequest();
      }
      const each = [];
      for (const one of ids) each.push(await handlers['shelf.undo']({ id: one }, deps, ctx));
      return {
        summary: each.map((r) => r.summary).join(' '),
        // What went wrong counts for the whole.
        result: (each.find((r) => r.result.status !== 'undone') ?? each[0])?.result as UndoResult,
      };
    }
    const result = await undoShelf(deps.api, deps.db, id === undefined ? { last: true } : { id }, {
      ...deps,
      active: false,
    });
    if (result.status === 'undone') await markPartUndone(deps, result.id);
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

  async 'developer.get'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return { settings: (await readDeveloperSettings(deps.api)).settings };
  },

  async 'developer.set'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainObject(raw) || Object.keys(raw).join() !== 'patch') throw new BadRequest();
    let patch: DeveloperSettingsPatch;
    try {
      patch = validateDeveloperPatch(raw.patch);
    } catch (e) {
      if (e instanceof InvalidSettingsError) throw new BadRequest();
      throw e;
    }
    return deps.locks.request('tagged-settings', async () => ({
      settings: await updateDeveloperSettings(deps.api, patch),
    }));
  },

  async 'settings.get'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (!isPlainEmptyObject(raw)) throw new BadRequest();
    return readSections(deps.api);
  },

  async 'settings.set'(raw, deps, ctx) {
    requireShelfPage(ctx);
    if (
      !isPlainObject(raw) ||
      !Object.hasOwn(raw, 'patch') ||
      (raw.section !== 'tags' && raw.section !== 'search' && raw.section !== 'look') ||
      Object.keys(raw).length !== 2
    ) {
      throw new BadRequest();
    }
    const section = raw.section;
    if (section === 'look') {
      let look: LookPatch;
      try {
        look = validateLookPatch(raw.patch);
      } catch (e) {
        if (e instanceof InvalidSettingsError) throw new BadRequest();
        throw e;
      }
      return deps.locks.request('tagged-settings', async () => {
        await updateLookSettings(deps.api, look);
        return readSections(deps.api);
      });
    }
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
      return readSections(deps.api);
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
    let made: ImportMade | undefined;
    const outcome = await importExport(deps, raw.json, {
      includeSettings: raw.includeSettings,
      onMade: (rows) => {
        made = rows;
      },
    });
    const rows = made as ImportMade | undefined;
    if (
      outcome.ok &&
      rows &&
      rows.pages.length + rows.tags.length + rows.workspaces.length + rows.groups.length > 0
    ) {
      const changedMore =
        outcome.pagesMerged +
          outcome.sitesAdded +
          outcome.settingsApplied.length +
          (outcome.environmentsAdded ?? 0) +
          (outcome.presetsAdded ?? 0) +
          (outcome.savedPathsAdded ?? 0) +
          (outcome.refusalsAdded ?? 0) +
          (outcome.dayLeftAdded ? 1 : 0) >
          0 || (outcome.readingAdded ?? 0) > rows.reading.length;
      const payload = importRunPayload(rows, deps.isPrivate, changedMore);
      await recordHistorySafe(deps.db, {
        kind: 'import.run',
        label: 'Imported backup',
        place: 'page',
        at: deps.now(),
        parts: [{ id: 'imp-0', payload }],
      });
    }
    return outcome;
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
  /** For the address bar: what the interface that is on lists for `input`, in its order. */
  search(input: string): Promise<OmniboxResult[]>;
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

const isReopen = (args: unknown): boolean =>
  typeof args === 'object' &&
  args !== null &&
  Object.keys(args).join() === 'reopen' &&
  (args as { reopen: unknown }).reopen === true;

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
    defaultTagsFor: createDefaultTagsFor({ api: deps.api, sites }),
  };
  return {
    async search(input) {
      await sites.ready();
      const found: OmniboxResult[] = (await readUiNext(full.api.storage.local))
        ? await searchLikeDialog(full, input)
        : (await runPaletteQuery(full, input)).results;
      return cleanSearch(full, found);
    },
    async warm() {
      try {
        await full.sites.ready();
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
        const shelfPages = policy.shelfPages ?? DEFAULT_SHELF_PAGES;
        let place: Place;
        if (pathname === '/popover.html') {
          place = 'dialog';
        } else if (shelfPages.includes(pathname)) {
          place = 'page';
        } else if (pathname === '/popup.html') {
          place = 'popup';
        } else {
          return { ok: false, error: 'bad-request' };
        }
        let handlerCtx: HandlerContext = {
          pathname,
          senderTabId: sTabId,
          policyOrigin: policy.origin,
          shelfPages,
          place,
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
        const access = accessOf(op);
        if (!access) return { ok: false, error: 'unknown-op' };
        const grade = access[place];
        const uiNext = grade === 'next' ? await readUiNext(full.api.storage.local) : false;
        if (!isAllowed(grade, uiNext)) {
          return { ok: false, error: 'bad-request' };
        }
        const dialogCommandId =
          op === 'commands.run' && isPlainObject(request.args)
            ? (request.args as { id?: unknown }).id
            : undefined;
        const dialogReadOnlyCommand =
          dialogCommandId === 'copy-url' || dialogCommandId === 'copy-markdown';
        if (place === 'dialog' && access.changes && !dialogReadOnlyCommand) {
          if (sTabId === undefined) return { ok: false, error: 'bad-request' };
          const tab = await full.api.tabs.get(sTabId).catch(() => undefined);
          if (!tab?.active) return { ok: false, error: 'bad-request' };
          const win = await full.api.windows.get(tab.windowId).catch(() => undefined);
          if (!win?.focused) return { ok: false, error: 'bad-request' };
        }
        const presenting = await readPresentingState(full.api);
        if (presenting.on && shownWhilePresenting(op as MessageOp) === 'held') {
          return { ok: false, error: 'presenting' };
        }
        if (op === 'popover.close') {
          const reopen = isReopen(request.args);
          if (pathname !== '/popover.html' || !(reopen || isPlainEmptyObject(request.args))) {
            return { ok: false, error: 'bad-request' };
          }
          const tabId = senderTabId(trusted) as number;
          await full.api.scripting.executeScript({
            target: { tabId },
            func: removePopoverFrame,
          });
          await revokePopoverCapability(full.api, tabId);
          if (reopen) {
            // Best effort: Chrome refuses when the window itself is no longer focused.
            const mode = handlerCtx.popover?.mode ?? 'palette';
            await rememberPopupMode(full.api, mode, full.now()).catch(() => undefined);
            await full.api.action.openPopup().catch(() => undefined);
          }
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
          // Asked again: it may have been turned on while this was being answered.
          const after = await readPresentingState(full.api);
          if (!after.on) return { ok: true, value } as MessageResponse;
          if (shownWhilePresenting(op as MessageOp) === 'held') {
            return { ok: false, error: 'presenting' };
          }
          const shown = await cleanAnswer(full, after, op as MessageOp, value);
          return { ok: true, value: shown } as MessageResponse;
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
