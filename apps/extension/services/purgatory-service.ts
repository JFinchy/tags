import browser from 'webextension-polyfill';

export interface PurgatoryEntry {
  tabId: number;
  untaggedSince: string; // ISO date
  url: string;
  title: string;
  favIconUrl?: string;
}

export interface ArchivedTab {
  id: string;
  url: string;
  title: string;
  favIconUrl?: string;
  archivedAt: string; // ISO date
  tags: string[];
}

export class PurgatoryService {
  private static STORAGE_KEY = 'purgatory_state';
  private static ARCHIVE_KEY = 'archived_tabs';
  private static RETENTION_DAYS = 7;

  /**
   * Initializes Purgatory by scanning current tabs
   */
  static async init(): Promise<void> {
    const tabs = await browser.tabs.query({});
    const { tabTags } = await browser.storage.local.get(['tabTags']);

    for (const tab of tabs) {
      if (tab.id) {
        const tags = tabTags?.[tab.id] || [];
        if (tags.length === 0) {
          await PurgatoryService.addToPurgatory(tab);
        } else {
          await PurgatoryService.removeFromPurgatory(tab.id);
        }
      }
    }

    // Run cleanup on init
    await PurgatoryService.cleanupExpiredTabs();
  }

  /**
   * Adds a tab to purgatory tracking if not already there
   */
  static async addToPurgatory(tab: browser.Tabs.Tab): Promise<void> {
    if (!tab.id) return;

    const state = await PurgatoryService.getPurgatoryState();
    if (!state[tab.id]) {
      state[tab.id] = {
        tabId: tab.id,
        untaggedSince: new Date().toISOString(),
        url: tab.url || '',
        title: tab.title || '',
        favIconUrl: tab.favIconUrl,
      };
      await PurgatoryService.savePurgatoryState(state);
      console.log(`Tab ${tab.id} added to Purgatory`);
    }
  }

  /**
   * Removes a tab from purgatory tracking
   */
  static async removeFromPurgatory(tabId: number): Promise<void> {
    const state = await PurgatoryService.getPurgatoryState();
    if (state[tabId]) {
      delete state[tabId];
      await PurgatoryService.savePurgatoryState(state);
      console.log(`Tab ${tabId} removed from Purgatory`);
    }
  }

  /**
   * Checks for expired tabs and archives them
   */
  static async cleanupExpiredTabs(): Promise<void> {
    const state = await PurgatoryService.getPurgatoryState();
    const now = new Date();
    const expiredIds: number[] = [];

    for (const id in state) {
      const entry = state[id];
      const since = new Date(entry.untaggedSince);
      const diffDays = (now.getTime() - since.getTime()) / (1000 * 60 * 60 * 24);

      if (diffDays >= PurgatoryService.RETENTION_DAYS) {
        expiredIds.push(entry.tabId);
      }
    }

    if (expiredIds.length > 0) {
      console.log(`Archiving ${expiredIds.length} expired tabs from Purgatory`);
      for (const tabId of expiredIds) {
        await PurgatoryService.archiveTab(tabId);
      }
    }
  }

  /**
   * Archives a specific tab: records its data and closes it
   */
  static async archiveTab(tabId: number): Promise<void> {
    try {
      const tab = await browser.tabs.get(tabId);
      if (!tab) return;

      const { tabTags } = await browser.storage.local.get(['tabTags']);
      const tags = tabTags?.[tabId] || [];

      const archivedTab: ArchivedTab = {
        id: `arc-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        url: tab.url || '',
        title: tab.title || '',
        favIconUrl: tab.favIconUrl,
        archivedAt: new Date().toISOString(),
        tags,
      };

      // Save to archive
      const { [PurgatoryService.ARCHIVE_KEY]: archives = [] } = await browser.storage.local.get([
        PurgatoryService.ARCHIVE_KEY,
      ]);
      archives.push(archivedTab);
      await browser.storage.local.set({ [PurgatoryService.ARCHIVE_KEY]: archives });

      // Close tab
      await browser.tabs.remove(tabId);

      // Clean up metadata
      await PurgatoryService.removeFromPurgatory(tabId);
      if (tabTags && tabTags[tabId]) {
        delete tabTags[tabId];
        await browser.storage.local.set({ tabTags });
      }
    } catch (error) {
      console.error(`Error archiving tab ${tabId}:`, error);
    }
  }

  /**
   * Restores an archived tab
   */
  static async restoreTab(archiveId: string): Promise<void> {
    const { [PurgatoryService.ARCHIVE_KEY]: archives = [] } = await browser.storage.local.get([
      PurgatoryService.ARCHIVE_KEY,
    ]);
    const index = archives.findIndex((a: ArchivedTab) => a.id === archiveId);

    if (index !== -1) {
      const tabData = archives.splice(index, 1)[0];
      const newTab = await browser.tabs.create({ url: tabData.url, active: true });

      // Re-assign tags if any
      if (tabData.tags.length > 0 && newTab.id) {
        const { tabTags = {} } = await browser.storage.local.get(['tabTags']);
        tabTags[newTab.id] = tabData.tags;
        await browser.storage.local.set({ tabTags });
      }

      await browser.storage.local.set({ [PurgatoryService.ARCHIVE_KEY]: archives });
    }
  }

  private static async getPurgatoryState(): Promise<Record<number, PurgatoryEntry>> {
    const result = await browser.storage.local.get([PurgatoryService.STORAGE_KEY]);
    return result[PurgatoryService.STORAGE_KEY] || {};
  }

  private static async savePurgatoryState(state: Record<number, PurgatoryEntry>): Promise<void> {
    await browser.storage.local.set({ [PurgatoryService.STORAGE_KEY]: state });
  }
}
