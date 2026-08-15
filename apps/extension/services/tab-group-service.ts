import browser from 'webextension-polyfill';

export class TabGroupService {
  /**
   * Syncs a specific tab's grouping based on its tags.
   */
  static async syncTab(tabId: number): Promise<void> {
    try {
      const tab = await browser.tabs.get(tabId);
      if (!tab) return;
      await this.processTab(tab);
    } catch (error) {
      console.error(`Error syncing tab ${tabId}:`, error);
    }
  }

  /**
   * Syncs all tabs in all windows.
   */
  static async syncAllTabs(): Promise<void> {
    try {
      const tabs = await browser.tabs.query({});
      for (const tab of tabs) {
        await this.processTab(tab);
      }
    } catch (error) {
      console.error('Error syncing all tabs:', error);
    }
  }

  /**
   * Core logic to process a single tab and assign it to a group.
   */
  private static async processTab(tab: browser.Tabs.Tab): Promise<void> {
    if (!tab.id || tab.windowId === browser.windows.WINDOW_ID_NONE) return;

    // Get tags for this tab
    const { tabTags } = await browser.storage.local.get(['tabTags']);
    const tags = tabTags?.[tab.id] || [];

    // If no tags, we currently do NOT ungroup. 
    // This allows users to have manual groups if they want, 
    // or we can decide to ungroup later. For now, strict: no tag = no action (or maybe ungroup if it WAS in a tag group?).
    // Let's implement: If tab has NO tags, but is in a group, leave it alone (user might have manually grouped it).
    // ONLY if it HAS tags do we enforce grouping.
    if (tags.length === 0) return;

    // "Conflict resolution: places the tab in the group of the first tag listed."
    const primaryTag = tags[0];

    // Find existing groups in this window
    const groups = await browser.tabs.query({ windowId: tab.windowId, title: primaryTag });
    // This query is wrong. browser.tabs.query doesn't query groups.
    // We need browser.tabGroups.query
    
    // Check if API is available (MV3 Chrome uses chrome.tabGroups, polyfill uses browser.tabGroups)
    // Note: 'tabGroups' permission is required in manifest.
    
    try {
        // Find if a group for this tag already exists in this window
        const groups = await browser.tabGroups.query({ windowId: tab.windowId, title: primaryTag });
        
        let groupId: number;

        if (groups.length > 0) {
            groupId = groups[0].id;
        } else {
            // Create new group
            // We need to pass tabIds to create a group.
            groupId = await browser.tabs.group({ tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
            
            // Get tag color if available to style the group.
            // `tags` is stored as a Record<id, Tag> (TagService's shape), not an array.
            const { tags: allTags } = await browser.storage.local.get(['tags']);
            const tagDef = allTags
              ? Object.values(allTags).find((t: any) => t.name === primaryTag)
              : undefined;
            
            // Map hex color to closest Chrome group color or just use a default
            // Chrome colors: grey, blue, red, yellow, green, pink, purple, cyan, orange
            const color = this.mapColorToChromeGroupColor(tagDef?.color);

            await browser.tabGroups.update(groupId, { 
                title: primaryTag,
                color: color 
            });
            return; // Tab already added during creation
        }

        // Add tab to existing group
        await browser.tabs.group({ groupId, tabIds: [tab.id] });

    } catch (error) {
        console.error("Tab Groups API error (ensure 'tabGroups' permission is in manifest):", error);
    }
  }

  /**
   * Maps a hex color to a supported Chrome Tab Group color.
   * Simple heuristic or random fallback.
   */
  private static mapColorToChromeGroupColor(hex?: string): "grey" | "blue" | "red" | "yellow" | "green" | "pink" | "purple" | "cyan" | "orange" {
      // Default list
      const colors = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"] as const;
      
      if (!hex) return "blue"; // Default

      // Very basic hash to pick a color if we can't do real color matching easily
      let hash = 0;
      for (let i = 0; i < hex.length; i++) {
          hash = hex.charCodeAt(i) + ((hash << 5) - hash);
      }
      return colors[Math.abs(hash) % colors.length];
  }
}
