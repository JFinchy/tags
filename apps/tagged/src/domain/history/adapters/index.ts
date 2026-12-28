import { createDayAdapter } from '../../day/history';
import { createOldAdapter } from '../../old/history';
import { createPileAdapter } from '../../pile/history';
import { createQuotesAdapter } from '../../quotes/history';
import { createStoredChangeAdapter } from '../../stored/undo';
import type { HistoryAdapter } from '../store';
import {
  createGroupsChangeAdapter,
  createLayoutsChangeAdapter,
  createTidyApplyAdapter,
} from './groups-layouts-adapters';
import { createWorkspaceChangeAdapter } from './project-adapters';
import {
  createArchiveMergeAdapter,
  createDevProfileAdapter,
  createImportRunAdapter,
  createPresentingAdapter,
  createReadingChangeAdapter,
  createShelfShelveAdapter,
  createSitePrivateAdapter,
  createSiteRuleDeleteAdapter,
  createSiteStorageAdapter,
  createTagsChangeAdapter,
  createTagsSubtreeAdapter,
  createWorkspaceDeleteAdapter,
  createWorkspaceNoteAdapter,
} from './saved-adapters';
import {
  createBulkCloseAdapter,
  createSnoozeAdapter,
  createStashSaveAdapter,
  createTabsArrangeAdapter,
  createTabsMetaAdapter,
  createWorkspaceSwitchAdapter,
  type HistoryAdapterDeps,
} from './tabs-adapters';

export const HISTORY_KINDS = [
  'bulk.close',
  'stash.save',
  'snooze.create',
  'tabs.arrange',
  'tabs.meta',
  'groups.change',
  'layouts.change',
  'tidy.apply',
  'tags.change',
  'tags.subtree',
  'reading.change',
  'links.pile',
  'shelf.shelve',
  'archive.merge',
  'workspaces.delete',
  'workspaces.switch',
  'workspaces.change',
  'workspaces.note',
  'presenting.start',
  'sites.delete',
  'sites.private',
  'import.run',
  'dev.profile',
  'site.storage',
  'quotes.change',
  'day.change',
  'stored.change',
  'pages.old',
] as const;

export type HistoryKind = (typeof HISTORY_KINDS)[number];
export type { HistoryAdapterDeps };

/** Unified registry of all History undo/redo adapters (tags-2c32). */
export function createHistoryAdapters(
  deps: HistoryAdapterDeps
): Record<HistoryKind, HistoryAdapter> {
  return {
    'bulk.close': createBulkCloseAdapter(deps),
    'stash.save': createStashSaveAdapter(deps),
    'snooze.create': createSnoozeAdapter(deps),
    'tabs.arrange': createTabsArrangeAdapter(deps),
    'tabs.meta': createTabsMetaAdapter(deps),
    'groups.change': createGroupsChangeAdapter(deps),
    'layouts.change': createLayoutsChangeAdapter(deps),
    'tidy.apply': createTidyApplyAdapter(deps),
    'tags.change': createTagsChangeAdapter(deps),
    'tags.subtree': createTagsSubtreeAdapter(deps),
    'reading.change': createReadingChangeAdapter(deps),
    'links.pile': createPileAdapter(deps),
    'shelf.shelve': createShelfShelveAdapter(deps),
    'archive.merge': createArchiveMergeAdapter(deps),
    'workspaces.delete': createWorkspaceDeleteAdapter(),
    'workspaces.switch': createWorkspaceSwitchAdapter(deps),
    'workspaces.change': createWorkspaceChangeAdapter(deps),
    'workspaces.note': createWorkspaceNoteAdapter(deps),
    'presenting.start': createPresentingAdapter(deps),
    'sites.delete': createSiteRuleDeleteAdapter(deps),
    'sites.private': createSitePrivateAdapter(deps),
    'import.run': createImportRunAdapter(deps),
    'dev.profile': createDevProfileAdapter(),
    'site.storage': createSiteStorageAdapter(),
    'quotes.change': createQuotesAdapter(deps),
    'day.change': createDayAdapter(deps),
    'stored.change': createStoredChangeAdapter(deps),
    'pages.old': createOldAdapter(deps),
  };
}
