import type { StashedGroup, TagColor } from '../db';
import { fold } from '../tags/names';

export const STATIC_COMMAND_IDS = [
  'stash-tab',
  'stash-window',
  'stash-group',
  'previous-tab',
  'suspend-tab',
  'suspend-others',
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
] as const;

export type StaticCommandId = (typeof STATIC_COMMAND_IDS)[number];
export type RestoreGroupCommandId = `restore-group:${string}`;
export type PaletteCommandId = StaticCommandId | RestoreGroupCommandId;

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
}

export interface CommandCatalogContext {
  activeGroup?: ActiveGroupContext;
  /** Absent when there is no tab to act on: the bulk tab commands are then left out. */
  hostTab?: HostTabContext;
  stashedGroups: readonly StashedGroup[];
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
  return STATIC_COMMAND_SET.has(id) || parseRestoreGroupId(id) !== null;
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
      title: 'Stash current tab',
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

  return items;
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
  return filterCommands(buildCommandCatalog(ctx), filter);
}
