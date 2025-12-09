import browser from 'webextension-polyfill';

export interface ExtensionTab {
  id: number;
  title: string;
  url: string;
  favIconUrl?: string;
  pinned: boolean;
  active: boolean;
  windowId: number;
  index: number;
  groupId?: number;
  tags: string[];
  status: 'active' | 'suspended' | 'pinned';
  lastAccessed: string;
}

export interface ExtensionState {
  activeWorkspace: string;
  workspaces: Record<string, any>;
  tabTags: Record<number, string[]>;
  tags: any[];
  recentTabs: number[];
}

export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  message?: string;
  timestamp: string;
}

/**
 * ExtensionService provides a clean API for modals to interact with Chrome APIs
 * and the background script without direct browser API calls
 */
export class ExtensionService {
  
  /**
   * Send a message to the background script
   */
  private static async sendMessage<T = any>(type: string, payload?: any): Promise<ApiResponse<T>> {
    try {
      const response = await browser.runtime.sendMessage({ type, payload });
      return response;
    } catch (error) {
      console.error(`Extension service error (${type}):`, error);
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString()
      };
    }
  }

  /**
   * Send a message to a specific tab (content script)
   */
  static async sendTabMessage<T = any>(tabId: number, type: string, payload?: any): Promise<ApiResponse<T>> {
    try {
      const response = await browser.tabs.sendMessage(tabId, { type, payload });
      return { success: true, data: response, timestamp: new Date().toISOString() };
    } catch (error) {
      console.error(`Extension service error (sendTabMessage ${type}):`, error);
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString()
      };
    }
  }

  /**
   * Open the Tag Manager overlay in the active tab
   */
  static async openTagManagerOverlay(): Promise<ApiResponse> {
    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) {
        return { success: false, message: 'No active tab found' };
      }
      return this.sendTabMessage(activeTab.id, 'TOGGLE_TAG_MANAGER');
    } catch (error) {
      return { success: false, message: 'Failed to open Tag Manager' };
    }
  }

  /**
   * Get current extension state from background script
   */
  static async getExtensionState(): Promise<ApiResponse<ExtensionState>> {
    return this.sendMessage<ExtensionState>('GET_EXTENSION_STATE');
  }

  /**
   * Get all tabs with enhanced information
   */
  static async getAllTabs(): Promise<ExtensionTab[]> {
    try {
      // Use message passing for content script compatibility
      const response = await this.sendMessage<any[]>('GET_ALL_TABS');
      const chromeTabs = response.data || []; // data is the array of tabs from background
      
      const stateResponse = await this.getExtensionState();
      const tabTags = stateResponse.data?.tabTags || {};

      const extensionTabs: ExtensionTab[] = chromeTabs.map((tab: any) => ({
        id: tab.id || 0,
        title: tab.title || 'Untitled',
        url: tab.url || '',
        favIconUrl: tab.favIconUrl,
        pinned: tab.pinned || false,
        active: tab.active || false,
        windowId: tab.windowId || 0,
        index: tab.index || 0,
        groupId: tab.groupId,
        tags: tabTags[tab.id || 0] || [],
        status: tab.pinned ? 'pinned' : (tab.discarded ? 'suspended' : 'active'),
        lastAccessed: new Date().toISOString()
      }));

      return extensionTabs;
    } catch (error) {
      console.error('Error getting all tabs:', error);
      return [];
    }
  }

  /**
   * Get all tab groups
   */
  static async getTabGroups(): Promise<any[]> {
    try {
      const response = await this.sendMessage<any[]>('GET_TAB_GROUPS');
      return response.data || [];
    } catch (error) {
      console.error('Error getting tab groups:', error);
      return [];
    }
  }

  /**
   * Group tabs
   */
  static async groupTabs(tabIds: number[], groupId?: number): Promise<ApiResponse<number>> {
    return this.sendMessage('GROUP_TABS', { tabIds, groupId });
  }

  /**
   * Update tab group
   */
  static async updateGroup(groupId: number, updateProperties: { title?: string; color?: string; collapsed?: boolean }): Promise<ApiResponse> {
    return this.sendMessage('UPDATE_GROUP', { groupId, updateProperties });
  }

  /**
   * Search tabs by query with include/exclude terms
   */
  static async searchTabs(query: string, includeTerms: string[] = [], excludeTerms: string[] = []): Promise<ExtensionTab[]> {
    const allTabs = await this.getAllTabs();
    
    if (!query && includeTerms.length === 0 && excludeTerms.length === 0) {
      return allTabs;
    }

    return allTabs.filter(tab => {
      const searchText = `${tab.title} ${tab.url} ${tab.tags.join(' ')}`.toLowerCase();
      
      // Basic query filter
      if (query && !searchText.includes(query.toLowerCase())) {
        return false;
      }

      // Include terms (all must match)
      if (includeTerms.length > 0) {
        const hasAllIncludes = includeTerms.every(term => 
          searchText.includes(term.toLowerCase())
        );
        if (!hasAllIncludes) return false;
      }

      // Exclude terms (none should match)
      if (excludeTerms.length > 0) {
        const hasAnyExclude = excludeTerms.some(term => 
          searchText.includes(term.toLowerCase())
        );
        if (hasAnyExclude) return false;
      }

      return true;
    });
  }

  /**
   * Workspace Management
   */
  static async switchWorkspace(workspaceId: string): Promise<ApiResponse> {
    return this.sendMessage('UPDATE_WORKSPACE', { workspaceId });
  }

  /**
   * Tab Management
   */
  static async activateTab(tabId: number): Promise<ApiResponse> {
    return this.sendMessage('ACTIVATE_TAB', { tabId });
  }

  static async suspendTab(tabId: number): Promise<ApiResponse> {
    return this.sendMessage('SUSPEND_TAB', { tabId });
  }

  static async closeTabs(tabIds: number[]): Promise<ApiResponse> {
    return this.sendMessage('CLOSE_TABS', { tabIds });
  }

  static async pinTab(tabId: number, pinned: boolean = true): Promise<ApiResponse> {
    return this.sendMessage('PIN_TAB', { tabId, pinned });
  }

  static async duplicateTab(tabId: number): Promise<ApiResponse> {
    return this.sendMessage('DUPLICATE_TAB', { tabId });
  }

  static async reloadTab(tabId: number): Promise<ApiResponse> {
    return this.sendMessage('RELOAD_TAB', { tabId });
  }

  static async reorderTabs(tabId: number, newIndex: number): Promise<ApiResponse> {
    return this.sendMessage('REORDER_TABS', { tabId, newIndex });
  }

  /**
   * Tag Management
   */
  static async addTagToTab(tabId: number, tagName: string): Promise<ApiResponse> {
    return this.sendMessage('ADD_TAG_TO_TAB', { tabId, tagName });
  }

  static async removeTagFromTab(tabId: number, tagName: string): Promise<ApiResponse> {
    return this.sendMessage('REMOVE_TAG_FROM_TAB', { tabId, tagName });
  }

  static async getTabTags(tabId: number): Promise<string[]> {
    try {
      const stateResponse = await this.getExtensionState();
      return stateResponse.data?.tabTags[tabId] || [];
    } catch (error) {
      console.error('Error getting tab tags:', error);
      return [];
    }
  }

  static async createTag(name: string, color?: string): Promise<ApiResponse> {
    try {
      const result = await browser.storage.local.get(['tags']);
      const tags = result.tags || [];
      
      const newTag = {
        id: `tag-${Date.now()}`,
        name: name.trim(),
        color: color || `#${Math.floor(Math.random()*16777215).toString(16)}`,
        count: 0,
        lastUsed: new Date().toISOString()
      };

      tags.push(newTag);
      await browser.storage.local.set({ tags });

      return {
        success: true,
        data: newTag,
        message: 'Tag created',
        timestamp: new Date().toISOString()
      };
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Failed to create tag',
        timestamp: new Date().toISOString()
      };
    }
  }

  static async getTags(): Promise<any[]> {
    try {
      const result = await browser.storage.local.get(['tags']);
      return result.tags || [];
    } catch (error) {
      console.error('Error getting tags:', error);
      return [];
    }
  }

  /**
   * Developer Tools
   */
  static async injectStorageScript(script: Function, args: any[] = []): Promise<ApiResponse> {
    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) {
        throw new Error('No active tab found');
      }

      return this.sendMessage('INJECT_STORAGE_SCRIPT', { 
        tabId: activeTab.id, 
        script: script.toString(), 
        args 
      });
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Failed to inject script',
        timestamp: new Date().toISOString()
      };
    }
  }

  static async getPageStorage(): Promise<{ localStorage: any[], sessionStorage: any[] }> {
    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) {
        throw new Error('No active tab found');
      }

      const results = await browser.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: () => {
          const data = {
            localStorage: [] as any[],
            sessionStorage: [] as any[]
          };

          // Get localStorage items
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key) {
              data.localStorage.push({
                key,
                value: localStorage.getItem(key),
                type: 'localStorage'
              });
            }
          }

          // Get sessionStorage items
          for (let i = 0; i < sessionStorage.length; i++) {
            const key = sessionStorage.key(i);
            if (key) {
              data.sessionStorage.push({
                key,
                value: sessionStorage.getItem(key),
                type: 'sessionStorage'
              });
            }
          }

          return data;
        }
      });

      return results[0]?.result || { localStorage: [], sessionStorage: [] };
    } catch (error) {
      console.error('Error getting page storage:', error);
      return { localStorage: [], sessionStorage: [] };
    }
  }

  static async setStorageItem(key: string, value: string, type: 'localStorage' | 'sessionStorage' = 'localStorage'): Promise<ApiResponse> {
    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) {
        throw new Error('No active tab found');
      }

      await browser.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: (key: string, value: string, type: string) => {
          if (type === 'localStorage') {
            localStorage.setItem(key, value);
          } else if (type === 'sessionStorage') {
            sessionStorage.setItem(key, value);
          }
        },
        args: [key, value, type]
      });

      return {
        success: true,
        message: `${type} item set`,
        timestamp: new Date().toISOString()
      };
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Failed to set storage item',
        timestamp: new Date().toISOString()
      };
    }
  }

  static async removeStorageItem(key: string, type: 'localStorage' | 'sessionStorage' = 'localStorage'): Promise<ApiResponse> {
    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (!activeTab?.id) {
        throw new Error('No active tab found');
      }

      await browser.scripting.executeScript({
        target: { tabId: activeTab.id },
        func: (key: string, type: string) => {
          if (type === 'localStorage') {
            localStorage.removeItem(key);
          } else if (type === 'sessionStorage') {
            sessionStorage.removeItem(key);
          }
        },
        args: [key, type]
      });

      return {
        success: true,
        message: `${type} item removed`,
        timestamp: new Date().toISOString()
      };
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Failed to remove storage item',
        timestamp: new Date().toISOString()
      };
    }
  }

  /**
   * Development utilities
   */
  static async openDevUrl(url: string): Promise<ApiResponse> {
    try {
      await browser.tabs.create({ url });
      return {
        success: true,
        message: 'URL opened',
        timestamp: new Date().toISOString()
      };
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Failed to open URL',
        timestamp: new Date().toISOString()
      };
    }
  }

  static async copyToClipboard(text: string): Promise<ApiResponse> {
    try {
      await navigator.clipboard.writeText(text);
      return {
        success: true,
        message: 'Copied to clipboard',
        timestamp: new Date().toISOString()
      };
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Failed to copy',
        timestamp: new Date().toISOString()
      };
    }
  }

  /**
   * Test background communication
   */
  static async testBackgroundCommunication(): Promise<ApiResponse> {
    return this.sendMessage('TEST_MESSAGE', { data: 'Hello from ExtensionService!' });
  }
}