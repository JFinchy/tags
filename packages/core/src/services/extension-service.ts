/**
 * Environment-agnostic browser API accessor.
 * Bypasses WXT auto-imports by using globalThis and bracket notation.
 */
const getBrowser = (): any => {
  if (typeof window === 'undefined') return undefined;
  const g = globalThis as any;
  return g['browser'] || g['chrome'];
};

import { BrowserStorageProvider } from '../browser/index.js';
import { TagService } from './index.js';

// Tag definitions (registry) are backed by TagService/BrowserStorageProvider rather than
// raw storage reads, since ExtensionService is called from multiple, memory-isolated
// extension contexts (popup, content script). A fresh instance per call avoids stale
// in-memory caches across those contexts — StorageProvider reads are cheap.
const freshTagService = async (): Promise<TagService> => {
  const service = new TagService(new BrowserStorageProvider('local'));
  await service.initialize();
  return service;
};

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
  archivedTabs: any[];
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
  static async sendMessage<T = any>(type: string, payload?: any): Promise<ApiResponse<T>> {
    try {
      const b = getBrowser();
      if (!b || !b['runtime'] || !b['runtime']['sendMessage']) {
        throw new Error('Extension runtime not available');
      }
      const response = await b['runtime']['sendMessage']({ type, payload });
      return response as ApiResponse<T>;
    } catch (error) {
      console.error(`Extension service error (${type}):`, error);
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Send a message to a specific tab (content script)
   */
  static async sendTabMessage<T = any>(
    tabId: number,
    type: string,
    payload?: any
  ): Promise<ApiResponse<T>> {
    try {
      const b = getBrowser();
      if (!b || !b['tabs'] || !b['tabs']['sendMessage']) {
        throw new Error('Extension tabs API not available');
      }
      const response = await b['tabs']['sendMessage'](tabId, { type, payload });
      return { success: true, data: response as T, timestamp: new Date().toISOString() };
    } catch (error) {
      console.error(`Extension service error (sendTabMessage ${type}):`, error);
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Open the Tag Manager overlay in the active tab
   */
  static async openTagManagerOverlay(): Promise<ApiResponse> {
    try {
      const b = getBrowser();
      if (!b || !b['tabs'] || !b['tabs']['query']) {
        return {
          success: false,
          message: 'Extension tabs API not available',
          timestamp: new Date().toISOString(),
        };
      }
      const [activeTab] = await b['tabs']['query']({ active: true, currentWindow: true });
      if (!activeTab?.id) {
        return {
          success: false,
          message: 'No active tab found',
          timestamp: new Date().toISOString(),
        };
      }
      return ExtensionService.sendTabMessage(activeTab.id, 'TOGGLE_TAG_MANAGER');
    } catch (error) {
      return {
        success: false,
        message: 'Failed to open Tag Manager',
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Get current extension state from background script
   */
  static async getExtensionState(): Promise<ApiResponse<ExtensionState>> {
    return ExtensionService.sendMessage<ExtensionState>('GET_EXTENSION_STATE');
  }

  /**
   * Get all tabs with enhanced information
   */
  static async getAllTabs(): Promise<ExtensionTab[]> {
    try {
      // Use message passing for content script compatibility
      const response = await ExtensionService.sendMessage<any[]>('GET_ALL_TABS');
      const chromeTabs = response.data || []; // data is the array of tabs from background

      const stateResponse = await ExtensionService.getExtensionState();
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
        status: tab.pinned ? 'pinned' : tab.discarded ? 'suspended' : 'active',
        lastAccessed: new Date().toISOString(),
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
      const response = await ExtensionService.sendMessage<any[]>('GET_TAB_GROUPS');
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
    return ExtensionService.sendMessage('GROUP_TABS', { tabIds, groupId });
  }

  /**
   * Update tab group
   */
  static async updateGroup(
    groupId: number,
    updateProperties: { title?: string; color?: string; collapsed?: boolean }
  ): Promise<ApiResponse> {
    return ExtensionService.sendMessage('UPDATE_GROUP', { groupId, updateProperties });
  }

  /**
   * Search tabs by query with include/exclude terms
   */
  static async searchTabs(
    query: string,
    includeTerms: string[] = [],
    excludeTerms: string[] = []
  ): Promise<ExtensionTab[]> {
    const allTabs = await ExtensionService.getAllTabs();

    if (!query && includeTerms.length === 0 && excludeTerms.length === 0) {
      return allTabs;
    }

    return allTabs.filter((tab) => {
      const searchText = `${tab.title} ${tab.url} ${tab.tags.join(' ')}`.toLowerCase();

      // Basic query filter
      if (query && !searchText.includes(query.toLowerCase())) {
        return false;
      }

      // Include terms (all must match)
      if (includeTerms.length > 0) {
        const hasAllIncludes = includeTerms.every((term) =>
          searchText.includes(term.toLowerCase())
        );
        if (!hasAllIncludes) return false;
      }

      // Exclude terms (none should match)
      if (excludeTerms.length > 0) {
        const hasAnyExclude = excludeTerms.some((term) => searchText.includes(term.toLowerCase()));
        if (hasAnyExclude) return false;
      }

      return true;
    });
  }

  /**
   * Workspace Management
   */
  static async switchWorkspace(workspaceId: string): Promise<ApiResponse> {
    return ExtensionService.sendMessage('UPDATE_WORKSPACE', { workspaceId });
  }

  /**
   * Tab Management
   */
  static async activateTab(tabId: number): Promise<ApiResponse> {
    return ExtensionService.sendMessage('ACTIVATE_TAB', { tabId });
  }

  static async suspendTab(tabId: number): Promise<ApiResponse> {
    return ExtensionService.sendMessage('SUSPEND_TAB', { tabId });
  }

  static async closeTabs(tabIds: number[]): Promise<ApiResponse> {
    return ExtensionService.sendMessage('CLOSE_TABS', { tabIds });
  }

  static async pinTab(tabId: number, pinned: boolean = true): Promise<ApiResponse> {
    return ExtensionService.sendMessage('PIN_TAB', { tabId, pinned });
  }

  static async duplicateTab(tabId: number): Promise<ApiResponse> {
    return ExtensionService.sendMessage('DUPLICATE_TAB', { tabId });
  }

  static async reloadTab(tabId: number): Promise<ApiResponse> {
    return ExtensionService.sendMessage('RELOAD_TAB', { tabId });
  }

  static async reorderTabs(tabId: number, newIndex: number): Promise<ApiResponse> {
    return ExtensionService.sendMessage('REORDER_TABS', { tabId, newIndex });
  }

  /**
   * Tag Management
   */
  static async addTagToTab(tabId: number, tagName: string): Promise<ApiResponse> {
    return ExtensionService.sendMessage('ADD_TAG_TO_TAB', { tabId, tagName });
  }

  static async removeTagFromTab(tabId: number, tagName: string): Promise<ApiResponse> {
    return ExtensionService.sendMessage('REMOVE_TAG_FROM_TAB', { tabId, tagName });
  }

  static async getTabTags(tabId: number): Promise<string[]> {
    try {
      const stateResponse = await ExtensionService.getExtensionState();
      return stateResponse.data?.tabTags[tabId] || [];
    } catch (error) {
      console.error('Error getting tab tags:', error);
      return [];
    }
  }

  static async createTag(name: string, color?: string): Promise<ApiResponse> {
    try {
      const b = getBrowser();
      if (!b || !b['storage'] || !b['storage']['local']) {
        throw new Error('Storage API not available');
      }
      const tagService = await freshTagService();
      const result = await tagService.createTag({ name: name.trim(), color });

      if (!result.success) {
        return {
          success: false,
          message: result.error?.message || 'Failed to create tag',
          timestamp: new Date().toISOString(),
        };
      }

      return {
        success: true,
        data: result.data,
        message: 'Tag created',
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Failed to create tag',
        timestamp: new Date().toISOString(),
      };
    }
  }

  static async getTags(): Promise<any[]> {
    try {
      const b = getBrowser();
      if (!b || !b['storage'] || !b['storage']['local']) return [];
      const tagService = await freshTagService();
      return tagService.getAllTags();
    } catch (error) {
      console.error('Error getting tags:', error);
      return [];
    }
  }

  /**
   * Developer Tools
   */
  static async injectStorageScript(script: string, args: any[] = []): Promise<ApiResponse> {
    return ExtensionService.sendMessage('INJECT_STORAGE_SCRIPT', { script, args });
  }

  static async getPageStorage(): Promise<{
    localStorage: any[];
    sessionStorage: any[];
    cookies: any[];
  }> {
    try {
      // Get LS and SS via background message handler (which will use executeScript)
      const storageResponse = await ExtensionService.sendMessage('GET_PAGE_STORAGE');
      return storageResponse.data || { localStorage: [], sessionStorage: [], cookies: [] };
    } catch (error) {
      console.error('Error getting page provider:', error);
      return { localStorage: [], sessionStorage: [], cookies: [] };
    }
  }

  static async setStorageItem(
    key: string,
    value: string,
    type: 'localStorage' | 'sessionStorage' | 'cookie' = 'localStorage'
  ): Promise<ApiResponse> {
    return ExtensionService.sendMessage('SET_STORAGE_ITEM', { key, value, type });
  }

  static async removeStorageItem(
    key: string,
    type: 'localStorage' | 'sessionStorage' | 'cookie' = 'localStorage'
  ): Promise<ApiResponse> {
    return ExtensionService.sendMessage('REMOVE_STORAGE_ITEM', { key, type });
  }

  static async getExtensionStorage(): Promise<Record<string, any>> {
    const response = await ExtensionService.sendMessage('GET_EXTENSION_STORAGE');
    return response.data || {};
  }

  static async removeExtensionStorageItem(key: string): Promise<ApiResponse> {
    return ExtensionService.sendMessage('REMOVE_EXTENSION_STORAGE_ITEM', { key });
  }

  static async clearExtensionStorage(): Promise<ApiResponse> {
    return ExtensionService.sendMessage('CLEAR_EXTENSION_STORAGE');
  }

  static async reloadExtension(): Promise<void> {
    await ExtensionService.sendMessage('RELOAD_EXTENSION');
  }

  /**
   * Development utilities
   */
  static async openDevUrl(url: string): Promise<ApiResponse> {
    return ExtensionService.sendMessage('OPEN_URL', { url });
  }

  static async copyToClipboard(text: string): Promise<ApiResponse> {
    try {
      await navigator.clipboard.writeText(text);
      return {
        success: true,
        message: 'Copied to clipboard',
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      return {
        success: false,
        message: error instanceof Error ? error.message : 'Failed to copy',
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Test background communication
   */
  static async testBackgroundCommunication(): Promise<ApiResponse> {
    return ExtensionService.sendMessage('TEST_MESSAGE', { data: 'Hello from ExtensionService!' });
  }
}
