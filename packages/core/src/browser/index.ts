// Browser API abstractions using webextension-polyfill for cross-browser compatibility

import browser from 'webextension-polyfill';
import type { StorageProvider, Tab, CreateTabData, UpdateTabData } from '../types/index.js';

// ============================================================================
// BROWSER STORAGE PROVIDER
// ============================================================================

export class BrowserStorageProvider implements StorageProvider {
  private area: 'local' | 'sync' | 'managed';

  constructor(area: 'local' | 'sync' | 'managed' = 'local') {
    this.area = area;
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const result = await browser.storage[this.area].get(key);
      return result[key] as T || null;
    } catch (error) {
      console.error(`Failed to get storage key "${key}":`, error);
      return null;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    try {
      await browser.storage[this.area].set({ [key]: value });
    } catch (error) {
      console.error(`Failed to set storage key "${key}":`, error);
      throw error;
    }
  }

  async remove(key: string): Promise<void> {
    try {
      await browser.storage[this.area].remove(key);
    } catch (error) {
      console.error(`Failed to remove storage key "${key}":`, error);
      throw error;
    }
  }

  async clear(): Promise<void> {
    try {
      await browser.storage[this.area].clear();
    } catch (error) {
      console.error('Failed to clear storage:', error);
      throw error;
    }
  }

  async getAll(): Promise<Record<string, unknown>> {
    try {
      return await browser.storage[this.area].get();
    } catch (error) {
      console.error('Failed to get all storage:', error);
      return {};
    }
  }

  onChanged(callback: (changes: { key: string; oldValue?: unknown; newValue?: unknown }[]) => void): void {
    browser.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === this.area) {
        const formattedChanges = Object.entries(changes).map(([key, change]) => ({
          key,
          oldValue: change.oldValue,
          newValue: change.newValue,
        }));
        callback(formattedChanges);
      }
    });
  }
}

// ============================================================================
// BROWSER TAB MANAGER
// ============================================================================

export class BrowserTabManager {
  private listeners: Map<string, Function> = new Map();

  async getAllTabs(): Promise<browser.Tabs.Tab[]> {
    return browser.tabs.query({});
  }

  async getActiveTab(): Promise<browser.Tabs.Tab | null> {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    return tabs[0] || null;
  }

  async createTab(data: { url: string; active?: boolean; pinned?: boolean }): Promise<browser.Tabs.Tab> {
    return browser.tabs.create({
      url: data.url,
      active: data.active ?? true,
      pinned: data.pinned ?? false,
    });
  }

  async updateTab(tabId: number, data: { url?: string; pinned?: boolean; muted?: boolean }): Promise<browser.Tabs.Tab> {
    return browser.tabs.update(tabId, data);
  }

  async removeTab(tabId: number): Promise<void> {
    await browser.tabs.remove(tabId);
  }

  async moveTabs(tabIds: number[], moveProperties: { windowId?: number; index: number }): Promise<browser.Tabs.Tab[]> {
    const result = await browser.tabs.move(tabIds, moveProperties);
    return Array.isArray(result) ? result : [result];
  }

  async groupTabs(tabIds: number[], groupId?: number): Promise<number | undefined> {
    // Tab groups API is experimental and not available in all browsers
    if ('tabGroups' in browser && browser.tabGroups) {
      try {
        return await (browser.tabGroups as any).group({ tabIds, groupId });
      } catch (error) {
        console.warn('Tab groups operation failed:', error);
      }
    }
    // Fallback for browsers without tab groups
    console.warn('Tab groups not supported in this browser');
    return undefined;
  }

  async discardTab(tabId: number): Promise<void> {
    try {
      await browser.tabs.discard(tabId);
    } catch (error) {
      console.warn('Tab discard failed:', error);
    }
  }

  async captureTab(tabId: number): Promise<string> {
    return browser.tabs.captureVisibleTab(undefined, { format: 'png', quality: 80 });
  }

  // Event listeners
  onTabCreated(callback: (tab: browser.Tabs.Tab) => void): void {
    const listener = (tab: browser.Tabs.Tab) => callback(tab);
    browser.tabs.onCreated.addListener(listener);
    this.listeners.set('created', listener);
  }

  onTabUpdated(callback: (tabId: number, changeInfo: browser.Tabs.OnUpdatedChangeInfoType, tab: browser.Tabs.Tab) => void): void {
    const listener = (tabId: number, changeInfo: browser.Tabs.OnUpdatedChangeInfoType, tab: browser.Tabs.Tab) => 
      callback(tabId, changeInfo, tab);
    browser.tabs.onUpdated.addListener(listener);
    this.listeners.set('updated', listener);
  }

  onTabRemoved(callback: (tabId: number, removeInfo: browser.Tabs.OnRemovedRemoveInfoType) => void): void {
    const listener = (tabId: number, removeInfo: browser.Tabs.OnRemovedRemoveInfoType) => 
      callback(tabId, removeInfo);
    browser.tabs.onRemoved.addListener(listener);
    this.listeners.set('removed', listener);
  }

  onTabActivated(callback: (activeInfo: browser.Tabs.OnActivatedActiveInfoType) => void): void {
    const listener = (activeInfo: browser.Tabs.OnActivatedActiveInfoType) => callback(activeInfo);
    browser.tabs.onActivated.addListener(listener);
    this.listeners.set('activated', listener);
  }

  onTabMoved(callback: (tabId: number, moveInfo: browser.Tabs.OnMovedMoveInfoType) => void): void {
    const listener = (tabId: number, moveInfo: browser.Tabs.OnMovedMoveInfoType) => 
      callback(tabId, moveInfo);
    browser.tabs.onMoved.addListener(listener);
    this.listeners.set('moved', listener);
  }

  removeAllListeners(): void {
    this.listeners.forEach((listener, event) => {
      switch (event) {
        case 'created':
          browser.tabs.onCreated.removeListener(listener as any);
          break;
        case 'updated':
          browser.tabs.onUpdated.removeListener(listener as any);
          break;
        case 'removed':
          browser.tabs.onRemoved.removeListener(listener as any);
          break;
        case 'activated':
          browser.tabs.onActivated.removeListener(listener as any);
          break;
        case 'moved':
          browser.tabs.onMoved.removeListener(listener as any);
          break;
      }
    });
    this.listeners.clear();
  }
}

// ============================================================================
// BROWSER WINDOW MANAGER
// ============================================================================

export class BrowserWindowManager {
  async getAllWindows(): Promise<browser.Windows.Window[]> {
    return browser.windows.getAll({ populate: true });
  }

  async getCurrentWindow(): Promise<browser.Windows.Window> {
    return browser.windows.getCurrent({ populate: true });
  }

  async createWindow(data: { url?: string; type?: browser.Windows.CreateType }): Promise<browser.Windows.Window> {
    return browser.windows.create(data);
  }

  async focusWindow(windowId: number): Promise<browser.Windows.Window> {
    return browser.windows.update(windowId, { focused: true });
  }

  onWindowCreated(callback: (window: browser.Windows.Window) => void): void {
    browser.windows.onCreated.addListener(callback);
  }

  onWindowRemoved(callback: (windowId: number) => void): void {
    browser.windows.onRemoved.addListener(callback);
  }

  onWindowFocusChanged(callback: (windowId: number) => void): void {
    browser.windows.onFocusChanged.addListener(callback);
  }
}

// ============================================================================
// BROWSER RUNTIME MANAGER
// ============================================================================

export class BrowserRuntimeManager {
  async sendMessage<T = any>(message: any): Promise<T> {
    return browser.runtime.sendMessage(message);
  }

  onMessage<T = any>(callback: (message: T, sender: browser.Runtime.MessageSender) => void | Promise<any>): void {
    const listener = (message: any, sender: browser.Runtime.MessageSender, sendResponse: (response: any) => void) => {
      try {
        const result = callback(message as T, sender);
        if (result instanceof Promise) {
          result.then(sendResponse).catch(console.error);
          return true; // Indicates async response
        }
      } catch (error) {
        console.error('Message handler error:', error);
      }
      return false;
    };
    browser.runtime.onMessage.addListener(listener as any);
  }

  onInstalled(callback: (details: browser.Runtime.OnInstalledDetailsType) => void): void {
    browser.runtime.onInstalled.addListener(callback);
  }

  onStartup(callback: () => void): void {
    browser.runtime.onStartup.addListener(callback);
  }

  getManifest(): any {
    return browser.runtime.getManifest();
  }

  getURL(path: string): string {
    return browser.runtime.getURL(path);
  }
}

// ============================================================================
// BROWSER PERMISSIONS MANAGER
// ============================================================================

export class BrowserPermissionsManager {
  async request(permissions: browser.Permissions.Permissions): Promise<boolean> {
    if (!browser.permissions) {
      console.warn('Permissions API not available');
      return false;
    }
    return browser.permissions.request(permissions);
  }

  async contains(permissions: browser.Permissions.Permissions): Promise<boolean> {
    if (!browser.permissions) {
      return false;
    }
    return browser.permissions.contains(permissions);
  }

  async remove(permissions: browser.Permissions.Permissions): Promise<boolean> {
    if (!browser.permissions) {
      return false;
    }
    return browser.permissions.remove(permissions);
  }

  onAdded(callback: (permissions: browser.Permissions.Permissions) => void): void {
    if (browser.permissions && browser.permissions.onAdded) {
      browser.permissions.onAdded.addListener(callback);
    }
  }

  onRemoved(callback: (permissions: browser.Permissions.Permissions) => void): void {
    if (browser.permissions && browser.permissions.onRemoved) {
      browser.permissions.onRemoved.addListener(callback);
    }
  }
}

// ============================================================================
// UNIFIED BROWSER API
// ============================================================================

export class BrowserAPI {
  public storage: BrowserStorageProvider;
  public tabs: BrowserTabManager;
  public windows: BrowserWindowManager;
  public runtime: BrowserRuntimeManager;
  public permissions: BrowserPermissionsManager;

  constructor(storageArea: 'local' | 'sync' | 'managed' = 'local') {
    this.storage = new BrowserStorageProvider(storageArea);
    this.tabs = new BrowserTabManager();
    this.windows = new BrowserWindowManager();
    this.runtime = new BrowserRuntimeManager();
    this.permissions = new BrowserPermissionsManager();
  }

  // Utility methods
  isExtensionContext(): boolean {
    return typeof browser !== 'undefined' && !!browser.runtime;
  }

  async getExtensionInfo() {
    if (!this.isExtensionContext()) {
      return null;
    }
    
    const manifest = this.runtime.getManifest();
    return {
      name: manifest.name,
      version: manifest.version,
      id: browser.runtime.id,
    };
  }

  // Helper to convert browser tab to our Tab interface
  convertBrowserTab(browserTab: browser.Tabs.Tab, workspaceId: string): Partial<Tab> {
    return {
      browserTabId: browserTab.id,
      url: browserTab.url || '',
      title: browserTab.title || '',
      favicon: browserTab.favIconUrl,
      workspaceId,
      isActive: browserTab.active || false,
      isPinned: browserTab.pinned || false,
      isAudible: browserTab.audible || false,
      metadata: {
        domain: browserTab.url ? new URL(browserTab.url).hostname : '',
        visitCount: 0,
        timeSpent: 0,
      },
      tags: [],
    };
  }
}

// Export singleton instance
export const browserAPI = new BrowserAPI();

// Export individual managers for specific use cases
export { browser };