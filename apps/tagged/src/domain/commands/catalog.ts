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

export interface CommandCatalogContext {
  activeGroup?: ActiveGroupContext;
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

  const recentGroups = [...ctx.stashedGroups]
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
    }
  );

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
