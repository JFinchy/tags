import type { StashedGroup, TagColor } from '../db';
import { LAYOUT_COMMAND_IDS } from '../layouts/commands';
import { fold } from '../tags/names';

export const STATIC_COMMAND_IDS = [
  'stash-tab',
  'stash-window',
  'stash-group',
  'previous-tab',
  'suspend-tab',
  'suspend-others',
  'copy-chat',
  'review-pr',
  'open-preview',
  'shelve-merged',
  'copy-url',
  'copy-markdown',
  'copy-group-markdown',
  'open-tagged-tab',
  'shelf-now',
  'undo-shelf',
  'open-shelf',
  'low-power',
  'open-performance',
  'snapshot-now',
  'open-snapshots',
  'restore-last-snapshot',
  'undo-bulk-close',
  'close-site',
  'close-site-all',
  'close-right',
  'close-others',
  'sort-by-site',
  'group-by-tag',
  'group-by-site',
  'snooze-tab',
  'snooze-group',
  'move-site-window',
  'add-site-rule',
  'mark-site-private',
  'open-workspaces',
  'tidy-tabs',
  'save-group-workspace',
  'group-by-workspace',
  'stash-tree',
  'group-tree',
  'other-devices',
  ...LAYOUT_COMMAND_IDS,
  'back-to-home',
  'add-reading',
  'add-reading-close',
  'open-reading',
  'do-this',
] as const;

export type StaticCommandId = (typeof STATIC_COMMAND_IDS)[number];
export type RestoreGroupCommandId = `restore-group:${string}`;
export type OpenWorkspaceCommandId = `open-workspace:${string}`;
export type OpenThreadCommandId = `open-thread:${string}`;
export type OpenDeviceCommandId = `open-device:${string}`;
export type OpenReviewCommandId = `open-review:${string}`;
export type PaletteCommandId =
  | OpenReviewCommandId
  | StaticCommandId
  | RestoreGroupCommandId
  | OpenWorkspaceCommandId
  | OpenThreadCommandId
  | OpenDeviceCommandId;

export interface PaletteCommandItem {
  id: PaletteCommandId;
  title: string;
  subtitle: string;
  color?: TagColor;
  hint?: string;
  keywords?: readonly string[];
}

export interface ActiveGroupContext {
  id: number;
  title: string;
  color: TagColor;
  tabCount: number;
  shared: boolean;
}

/** The tab the bulk commands are relative to (the one the palette was opened over). */
export interface HostTabContext {
  /** Its site (`github.com`), when it is a web page. The "from {site}" commands need one. */
  site?: string;
  /** How many open tabs it opened, directly or not. */
  children?: number;
  /** It is pinned, its site has a Home URL and it is somewhere else (§7.10). */
  home?: boolean;
  /** It is a pane of a split view, so stashing it takes the other pane too (§7.15). */
  split?: boolean;
}

export interface CommandCatalogContext {
  activeGroup?: ActiveGroupContext;
  /** Absent when there is no tab to act on: the bulk tab commands are then left out. */
  hostTab?: HostTabContext;
  stashedGroups: readonly StashedGroup[];
  workspaces?: ReadonlyArray<{ id: string; name: string; color: TagColor }>;
  /** Split view and tiling (§7.15). Swap is listed only when it can work. */
  layout?: { canSwap: boolean };
  /** Developer commands (§7.17): the tab can be copied for chat, a pull request can be reviewed. */
  dev?: { copyForChat: boolean; review?: string };
  /** Connected GitHub: the preview link, merged tabs and the review queue. */
  github?: readonly PaletteCommandItem[];
  /** Tabs from other devices; `undefined` when the `sessions` permission is off. */
  devices?: ReadonlyArray<{ sessionId: string; title: string; url: string; device: string }>;
}

const STATIC_COMMAND_SET = new Set<string>(STATIC_COMMAND_IDS);
const RESTORE_PREFIX = 'restore-group:';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_RESTORE_GROUPS_IN_PALETTE = 5;

export function restoreGroupCommandId(id: string): RestoreGroupCommandId {
  return `${RESTORE_PREFIX}${id}`;
}

export function parseRestoreGroupId(id: string): string | null {
  if (!id.startsWith(RESTORE_PREFIX)) return null;
  const raw = id.slice(RESTORE_PREFIX.length);
  return UUID_RE.test(raw) ? raw : null;
}

/** Strict allowlist validator for `commands.run` ids received over runtime messaging. */
export function isValidCommandId(id: unknown): id is PaletteCommandId {
  if (typeof id !== 'string') return false;
  return (
    STATIC_COMMAND_SET.has(id) ||
    parseRestoreGroupId(id) !== null ||
    parseOpenDeviceId(id) !== null ||
    parseOpenReviewId(id) !== null ||
    parseOpenWorkspaceId(id) !== null ||
    parseOpenThreadId(id) !== null
  );
}

const OPEN_REVIEW_PREFIX = 'open-review:';
export const openReviewCommandId = (key: string): OpenReviewCommandId =>
  `${OPEN_REVIEW_PREFIX}${key}`;
/** The review-queue row (`owner/repo#482`) a command id names. */
export function parseOpenReviewId(id: string): string | null {
  if (!id.startsWith(OPEN_REVIEW_PREFIX) || id.length > 220) return null;
  const raw = id.slice(OPEN_REVIEW_PREFIX.length);
  return /^[a-z0-9_.-]+\/[a-z0-9_.-]+#\d{1,9}$/.test(raw) ? raw : null;
}

const OPEN_DEVICE_PREFIX = 'open-device:';
export const openDeviceCommandId = (sessionId: string): OpenDeviceCommandId =>
  `${OPEN_DEVICE_PREFIX}${sessionId}`;
export function parseOpenDeviceId(id: string): string | null {
  if (!id.startsWith(OPEN_DEVICE_PREFIX)) return null;
  const raw = id.slice(OPEN_DEVICE_PREFIX.length);
  return /^[\w.:-]{1,100}$/.test(raw) ? raw : null;
}

const OPEN_WORKSPACE_PREFIX = 'open-workspace:';
export const openWorkspaceCommandId = (id: string): OpenWorkspaceCommandId =>
  `${OPEN_WORKSPACE_PREFIX}${id}`;
export function parseOpenWorkspaceId(id: string): string | null {
  if (!id.startsWith(OPEN_WORKSPACE_PREFIX)) return null;
  const raw = id.slice(OPEN_WORKSPACE_PREFIX.length);
  return UUID_RE.test(raw) ? raw : null;
}

const OPEN_THREAD_PREFIX = 'open-thread:';
const THREAD_ID = /^(?:[A-Z][A-Z0-9]{0,15}-\d{1,9}|[\w.-]+\/[\w.-]+#\d{1,9})$/;
export const openThreadCommandId = (ref: string): OpenThreadCommandId =>
  `${OPEN_THREAD_PREFIX}${ref}`;
/** The thread a command id names (`ENG-142`, `owner/repo#482`). */
export function parseOpenThreadId(id: string): string | null {
  if (!id.startsWith(OPEN_THREAD_PREFIX) || id.length > 200) return null;
  const raw = id.slice(OPEN_THREAD_PREFIX.length);
  return THREAD_ID.test(raw) ? raw : null;
}

function layoutCommands({ canSwap }: { canSwap: boolean }): PaletteCommandItem[] {
  const item = (id: PaletteCommandId, title: string, subtitle: string): PaletteCommandItem => ({
    id,
    title,
    subtitle,
    keywords: ['window', 'tile', 'layout', 'arrange', 'split'],
  });
  return [
    ...(canSwap ? [item('swap-panes', 'Swap split view sides', 'this tab and its pane')] : []),
    item('tile-halves', 'Tile windows in halves', 'this window and the last one used'),
    item('tile-main-side', 'Tile windows as main and side', 'two thirds and one third'),
    item('tile-quarters', 'Tile windows in quarters', 'up to four windows'),
    item('tile-left', 'This window: left half', 'of the screen it is on'),
    item('tile-right', 'This window: right half', 'of the screen it is on'),
    item('merge-windows', 'Merge windows', 'every window into this one, groups and pins kept'),
    item('undo-layout', 'Undo tiling or merge', 'put the windows back'),
  ];
}

/** The developer commands the tab makes possible, ahead of the plain copy ones. */
function devCommands(dev: CommandCatalogContext['dev']): PaletteCommandItem[] {
  const out: PaletteCommandItem[] = [];
  if (dev?.copyForChat) {
    out.push({
      id: 'copy-chat',
      title: 'Copy for chat',
      subtitle: 'a short Markdown link for this pull request, issue or ticket',
      keywords: ['clipboard', 'markdown', 'slack', 'link'],
    });
  }
  if (dev?.review) {
    out.push({
      id: 'review-pr',
      title: 'Review PR beside localhost or preview',
      subtitle: `Files of ${dev.review}, side by side`,
      keywords: ['pull request', 'diff', 'split', 'compare'],
    });
  }
  return out;
}

/**
 * Builds the live M1 `>` command catalog from the active group and most recent stashed groups.
 * Only commands implemented in M1 are included.
 */
export function buildCommandCatalog(ctx: CommandCatalogContext): PaletteCommandItem[] {
  const group = ctx.activeGroup;
  const groupLabel = group ? group.title.trim() || 'Untitled group' : '';
  const groupTabsLabel = group
    ? `${groupLabel} · ${group.tabCount} ${group.tabCount === 1 ? 'tab' : 'tabs'}`
    : '';

  // A Shelf-unit row is restored (and undone) from the Shelf view, with its own bookkeeping:
  // a palette restore would bypass it. Only the person's real stashed groups belong here.
  const recentGroups = [...ctx.stashedGroups]
    .filter((g) => g.shelf === undefined)
    .sort((a, b) => b.stashedAt - a.stashedAt)
    .slice(0, MAX_RESTORE_GROUPS_IN_PALETTE);

  const items: PaletteCommandItem[] = [
    {
      id: 'stash-tab',
      title: ctx.hostTab?.split ? 'Stash current tab and its split partner' : 'Stash current tab',
      subtitle: 'bookmark and close active tab',
      keywords: ['bookmark', 'close', 'save'],
    },
    {
      id: 'stash-window',
      title: 'Stash this window',
      subtitle: 'except pinned tabs',
      keywords: ['window', 'bookmark', 'close', 'all'],
    },
  ];

  if (group && !group.shared) {
    items.push({
      id: 'stash-group',
      title: 'Stash current group',
      subtitle: groupTabsLabel,
      color: group.color,
      keywords: ['group', 'bookmark', 'tag', 'close'],
    });
  }

  for (const stashed of recentGroups) {
    const label = stashed.title.trim() || 'Untitled group';
    items.push({
      id: restoreGroupCommandId(stashed.id),
      title: `Restore stashed group: ${label}`,
      subtitle: `${stashed.pageKeys.length} ${stashed.pageKeys.length === 1 ? 'page' : 'pages'}`,
      color: stashed.color,
      keywords: ['reopen', 'group', 'restore', label],
    });
  }

  items.push(
    {
      id: 'previous-tab',
      title: 'Previous tab',
      subtitle: 'jump to last active tab',
      keywords: ['mru', 'switch', 'back', 'toggle'],
    },
    {
      id: 'suspend-tab',
      title: 'Suspend this tab',
      subtitle: 'unload it from memory; it reloads when you open it',
      keywords: ['discard', 'sleep', 'memory', 'unload'],
    },
    {
      id: 'suspend-others',
      title: 'Suspend other tabs in window',
      subtitle: 'keeps this tab, pinned and audible tabs loaded',
      keywords: ['discard', 'sleep', 'memory', 'unload', 'background'],
    },
    ...devCommands(ctx.dev),
    {
      id: 'copy-url',
      title: 'Copy URL',
      subtitle: 'of the active tab',
      keywords: ['clipboard', 'link'],
    },
    {
      id: 'copy-markdown',
      title: 'Copy as Markdown link',
      subtitle: '[title](url) of the active tab',
      keywords: ['clipboard', 'md', 'markdown'],
    }
  );

  if (group) {
    items.push({
      id: 'copy-group-markdown',
      title: 'Copy group as Markdown',
      subtitle: groupTabsLabel,
      color: group.color,
      keywords: ['clipboard', 'markdown', 'list', 'group'],
    });
  }

  items.push(
    {
      id: 'open-tagged-tab',
      title: 'Open Tagged tab',
      subtitle: 'full archive and search',
      keywords: ['home', 'archive', 'full'],
    },
    {
      id: 'shelf-now',
      title: 'Run Shelf now',
      subtitle: 'bookmark and close tabs past their idle time',
      keywords: ['shelf', 'sweep', 'idle', 'archive', 'clean'],
    },
    {
      id: 'undo-shelf',
      title: 'Undo last Shelf',
      subtitle: 'reopen the tab Shelf closed most recently',
      keywords: ['shelf', 'reopen', 'undo'],
    },
    {
      id: 'open-shelf',
      title: 'Open Shelf',
      subtitle: 'upcoming and recently shelved tabs',
      keywords: ['shelf', 'idle', 'settings'],
    },
    {
      id: 'low-power',
      title: 'Low power mode: toggle',
      subtitle: 'mute and suspend background tabs now',
      keywords: ['low power', 'battery', 'energy', 'performance', 'mute', 'memory', 'cpu'],
    },
    {
      id: 'open-performance',
      title: 'Open Performance',
      subtitle: 'memory, CPU, flagged tabs and low power',
      keywords: ['memory', 'cpu', 'heavy', 'flagged', 'low power', 'performance'],
    }
  );

  items.push(
    {
      id: 'snapshot-now',
      title: 'Snapshot now',
      subtitle: 'save the open tabs of every window',
      keywords: ['backup', 'session', 'save'],
    },
    {
      id: 'open-snapshots',
      title: 'Open snapshots',
      subtitle: 'browse and restore saved sessions',
      keywords: ['backup', 'session', 'restore', 'history'],
    },
    {
      id: 'restore-last-snapshot',
      title: 'Restore last snapshot',
      subtitle: 'reopen the newest snapshot tabs that are not open now',
      keywords: ['backup', 'session', 'undo', 'reopen'],
    },
    {
      id: 'undo-bulk-close',
      title: 'Undo last bulk close',
      subtitle: 'reopen the tabs the last bulk close shut (one hour, this browser session)',
      keywords: ['bulk', 'undo', 'reopen', 'close', 'restore'],
    }
  );

  if (ctx.hostTab?.home) {
    items.push({
      id: 'back-to-home',
      title: 'Back to home',
      subtitle: 'return this pinned tab to its site’s Home URL',
      keywords: ['home', 'pinned', 'reset'],
    });
  }

  if (ctx.hostTab) {
    items.push(...bulkCommands(ctx.hostTab));
    items.push(
      {
        id: 'group-by-tag',
        title: 'Group tabs by tag',
        subtitle: 'ungrouped tabs in this window, by their first tag',
        keywords: ['organise', 'organize', 'tab group', 'bulk'],
      },
      {
        id: 'group-by-site',
        title: 'Group tabs by site',
        subtitle: 'ungrouped tabs in this window, by site',
        keywords: ['organise', 'organize', 'tab group', 'domain', 'bulk'],
      },
      {
        id: 'snooze-tab',
        title: 'Snooze this tab…',
        subtitle: 'close it and bring it back later',
        keywords: ['later', 'remind', 'postpone', 'defer', 'wake'],
      }
    );
    if (group && !group.shared) {
      items.push({
        id: 'snooze-group',
        title: 'Snooze group…',
        subtitle: groupTabsLabel,
        color: group.color,
        keywords: ['later', 'remind', 'postpone', 'defer', 'wake', 'group'],
      });
    }
  }

  if (ctx.layout) items.push(...layoutCommands(ctx.layout));

  for (const w of ctx.workspaces ?? []) {
    items.push({
      id: openWorkspaceCommandId(w.id),
      title: `Open workspace @${w.name}`,
      subtitle: 'as a tab group, or jump to it',
      color: w.color,
      keywords: ['workspace', 'group', 'jump', w.name],
    });
  }
  if (ctx.hostTab?.site !== undefined) {
    items.push(
      {
        id: 'add-reading',
        title: 'Add to Reading',
        subtitle: 'read this page later; the tab stays open',
        keywords: ['read later', 'article', 'queue', 'save'],
      },
      {
        id: 'add-reading-close',
        title: ctx.hostTab.split
          ? 'Add to Reading and close (this pane only)'
          : 'Add to Reading and close',
        subtitle: 'bookmark this page, then close its tab',
        keywords: ['read later', 'article', 'queue', 'stash'],
      }
    );
  }
  items.push({
    id: 'open-reading',
    title: 'Open Reading',
    subtitle: 'articles you mean to read',
    keywords: ['read later', 'article', 'queue'],
  });
  items.push({
    id: 'do-this',
    title: 'Do this…',
    subtitle: 'type what you want done; you see it before anything happens',
    keywords: ['ask', 'request', 'ai', 'natural language'],
  });
  items.push({
    id: 'tidy-tabs',
    title: 'Tidy my tabs',
    subtitle: 'preview groups for loose tabs; nothing moves until you say',
    keywords: ['tidy', 'organise', 'organize', 'cluster', 'group', 'ai'],
  });
  items.push({
    id: 'open-workspaces',
    title: 'Open Workspaces',
    subtitle: 'create and edit saved tag queries',
    keywords: ['workspace', 'new', 'edit'],
  });
  if (group && !group.shared) {
    items.push({
      id: 'save-group-workspace',
      title: 'Save group as workspace',
      subtitle: groupTabsLabel,
      color: group.color,
      keywords: ['workspace', 'group', 'tag'],
    });
  }
  if (ctx.hostTab) {
    items.push({
      id: 'group-by-workspace',
      title: 'Group tabs by workspace',
      subtitle: 'ungrouped tabs in this window',
      keywords: ['organise', 'organize', 'tab group', 'bulk'],
    });
  }

  const children = ctx.hostTab?.children ?? 0;
  if (children > 0) {
    const opened = `${children} opened ${children === 1 ? 'tab' : 'tabs'}`;
    items.push(
      {
        id: 'stash-tree',
        title: 'Stash this tab and the tabs it opened',
        subtitle: opened,
        keywords: ['lineage', 'children', 'bookmark', 'close', 'opened from'],
      },
      {
        id: 'group-tree',
        title: 'Group this tab with the tabs it opened',
        subtitle: opened,
        keywords: ['lineage', 'children', 'tab group', 'opened from'],
      }
    );
  }
  return items;
}

/** Remote tabs are listed only for a typed filter, so they never bury the commands. */
function deviceCommands(ctx: CommandCatalogContext, filter: string): PaletteCommandItem[] {
  if (!ctx.devices) {
    return [
      {
        id: 'other-devices',
        title: 'Turn on tabs from other devices',
        subtitle: 'in Settings; reads what Chrome sync already has',
        keywords: ['phone', 'laptop', 'sync', 'remote', 'sessions'],
      },
    ];
  }
  if (!filter.trim()) return [];
  return ctx.devices.map((t) => ({
    id: openDeviceCommandId(t.sessionId),
    title: t.title,
    subtitle: `open tab on ${t.device}`,
    keywords: ['other device', 'remote', t.url],
  }));
}

function bulkCommands(host: HostTabContext): PaletteCommandItem[] {
  const items: PaletteCommandItem[] = [];
  const site = host.site;
  if (site) {
    items.push(
      {
        id: 'add-site-rule',
        title: `Add site rule for ${site}`,
        subtitle: 'tags, Shelf, duplicates and memory for this site',
        keywords: ['sites', 'rule', 'pattern', 'domain', 'settings'],
      },
      {
        id: 'mark-site-private',
        title: `Mark ${site} private`,
        subtitle: 'Tagged will never save, search, stash or snapshot it',
        keywords: ['sites', 'privacy', 'hide', 'rule', 'domain'],
      }
    );
    items.push({
      id: 'close-site',
      title: `Close tabs from ${site}`,
      subtitle: 'in this window; not pinned, playing sound or this tab',
      keywords: ['bulk', 'domain', 'website', 'close'],
    });
  }
  items.push(
    {
      id: 'close-right',
      title: 'Close tabs to the right',
      subtitle: 'of this tab, in this window',
      keywords: ['bulk', 'close', 'after'],
    },
    {
      id: 'close-others',
      title: 'Close other tabs',
      subtitle: 'in this window; keeps this tab, pinned and playing tabs',
      keywords: ['bulk', 'close', 'everything'],
    },
    {
      id: 'sort-by-site',
      title: 'Sort tabs by site',
      subtitle: 'this window; pinned tabs stay first',
      keywords: ['bulk', 'order', 'organise', 'organize', 'domain'],
    }
  );
  if (site) {
    items.push(
      {
        id: 'close-site-all',
        title: `Close tabs from ${site} in all windows`,
        subtitle: 'not pinned, playing sound or this tab',
        keywords: ['bulk', 'domain', 'website', 'close', 'every'],
      },
      {
        id: 'move-site-window',
        title: `Move tabs from ${site} to a new window`,
        subtitle: 'from this window; pinned tabs stay',
        keywords: ['bulk', 'domain', 'website', 'detach', 'separate'],
      }
    );
  }
  return items;
}

/** Case-folded multi-term matcher over command title, subtitle, and keywords. */
export function filterCommands(
  commands: readonly PaletteCommandItem[],
  filter: string
): PaletteCommandItem[] {
  const foldedFilter = fold(filter).trim();
  const terms = foldedFilter.split(/\s+/u).filter(Boolean);
  if (terms.length === 0) return [...commands];

  const phrase = terms.join(' ');
  const matched: Array<{ item: PaletteCommandItem; rank: number }> = [];
  for (const item of commands) {
    const title = fold(item.title);
    const hay = fold([item.title, item.subtitle, ...(item.keywords ?? [])].join(' '));
    if (!terms.every((t) => hay.includes(t))) continue;
    const rank = title.startsWith(phrase) ? 0 : terms.every((t) => title.includes(t)) ? 1 : 2;
    matched.push({ item, rank });
  }
  matched.sort((a, b) => a.rank - b.rank);
  return matched.map((m) => m.item);
}

export function listCommands(ctx: CommandCatalogContext, filter: string): PaletteCommandItem[] {
  return filterCommands(
    [...buildCommandCatalog(ctx), ...(ctx.github ?? []), ...deviceCommands(ctx, filter)],
    filter
  );
}
