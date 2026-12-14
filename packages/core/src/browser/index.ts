/**
 * Environment-agnostic browser API accessor.
 * Designed to work in:
 * 1. Web App (Mock mode) - returns undefined
 * 2. Extension Background (MV3 service worker, globalThis === self) - returns browser/chrome
 * 3. Extension Content Script - returns browser/chrome
 *
 * Must use globalThis, not window/global: MV3 service workers have neither
 * window nor Node's global, so those checks always returned undefined here
 * and silently no-op'd every storage read/write in the background context.
 */
const getExtensionApi = (): any => {
  const g = globalThis as any;
  return g['browser'] || g['chrome'];
};

import type { CreateTabData, StorageProvider, Tab, UpdateTabData } from '../types/index.js';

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
      const api = getExtensionApi();
      if (!api) return null;
      const s = api['storage'];
      if (!s) return null;
      const result = await s[this.area].get(key);
      return (result[key] as T) || null;
    } catch (error) {
      console.error(`Failed to get provider key "${key}":`, error);
      return null;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    try {
      const api = getExtensionApi();
      if (!api) return;
      const s = api['storage'];
      if (!s) return;
      await s[this.area].set({ [key]: value });
    } catch (error) {
      console.error(`Failed to set provider key "${key}":`, error);
      throw error;
    }
  }

  async remove(key: string): Promise<void> {
    try {
      const api = getExtensionApi();
      if (!api) return;
      const s = api['storage'];
      if (!s) return;
      await s[this.area].remove(key);
    } catch (error) {
      console.error(`Failed to remove provider key "${key}":`, error);
      throw error;
    }
  }

  async clear(): Promise<void> {
    try {
      const api = getExtensionApi();
      if (!api) return;
      const s = api['storage'];
      if (!s) return;
      await s[this.area].clear();
    } catch (error) {
      console.error('Failed to clear provider:', error);
      throw error;
    }
  }

  async getAll(): Promise<Record<string, unknown>> {
    try {
      const api = getExtensionApi();
      if (!api) return {};
      const s = api['storage'];
      if (!s) return {};
      return await s[this.area].get();
    } catch (error) {
      console.error('Failed to get all provider:', error);
      return {};
    }
  }

  onChanged(
    callback: (changes: { key: string; oldValue?: unknown; newValue?: unknown }[]) => void
  ): void {
    const api = getExtensionApi();
    if (!api) return;
    const s = api['storage'];
    if (!s || !s['onChanged']) return;
    s['onChanged'].addListener((changes: any, areaName: string) => {
      if (areaName === this.area) {
        const formattedChanges = Object.entries(changes).map(([key, change]: [string, any]) => ({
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

  async getAllTabs(): Promise<any[]> {
    const api = getExtensionApi();
    if (!api || !api['tabs']) return [];
    return api['tabs'].query({});
  }

  async getActiveTab(): Promise<any | null> {
    const api = getExtensionApi();
    if (!api || !api['tabs']) return null;
    const tabs = await api['tabs'].query({ active: true, currentWindow: true });
    return tabs[0] || null;
  }

  async createTab(data: { url: string; active?: boolean; pinned?: boolean }): Promise<any> {
    const api = getExtensionApi();
    if (!api || !api['tabs']) return null;
    return api['tabs'].create({
      url: data.url,
      active: data.active ?? true,
      pinned: data.pinned ?? false,
    });
  }

  async updateTab(
    tabId: number,
    data: { url?: string; pinned?: boolean; muted?: boolean }
  ): Promise<any> {
    const api = getExtensionApi();
    if (!api || !api['tabs']) return null;
    return api['tabs'].update(tabId, data);
  }

  async removeTab(tabId: number): Promise<void> {
    const api = getExtensionApi();
    if (!api || !api['tabs']) return;
    await api['tabs'].remove(tabId);
  }

  async moveTabs(
    tabIds: number[],
    moveProperties: { windowId?: number; index: number }
  ): Promise<any[]> {
    const api = getExtensionApi();
    if (!api || !api['tabs']) return [];
    const result = await api['tabs'].move(tabIds, moveProperties);
    return Array.isArray(result) ? result : [result];
  }

  async groupTabs(tabIds: number[], groupId?: number): Promise<number | undefined> {
    const api = getExtensionApi();
    if (!api || !api['tabGroups']) {
      console.warn('Tab groups not supported in this browser');
      return undefined;
    }
    try {
      return await api['tabGroups'].group({ tabIds, groupId });
    } catch (error) {
      console.warn('Tab groups operation failed:', error);
      return undefined;
    }
  }

  async discardTab(tabId: number): Promise<void> {
    const api = getExtensionApi();
    if (!api || !api['tabs'] || !api['tabs']['discard']) return;
    try {
      await api['tabs'].discard(tabId);
    } catch (error) {
      console.warn('Tab discard failed:', error);
    }
  }

  async captureTab(tabId: number): Promise<string> {
    const api = getExtensionApi();
    if (!api || !api['tabs']) return '';
    return api['tabs'].captureVisibleTab(undefined, { format: 'png', quality: 80 });
  }

  // Event listeners
  onTabCreated(callback: (tab: any) => void): void {
    const api = getExtensionApi();
    if (!api || !api['tabs'] || !api['tabs']['onCreated']) return;
    const listener = (tab: any) => callback(tab);
    api['tabs']['onCreated'].addListener(listener);
    this.listeners.set('created', listener);
  }

  onTabUpdated(callback: (tabId: number, changeInfo: any, tab: any) => void): void {
    const api = getExtensionApi();
    if (!api || !api['tabs'] || !api['tabs']['onUpdated']) return;
    const listener = (tabId: number, changeInfo: any, tab: any) => callback(tabId, changeInfo, tab);
    api['tabs']['onUpdated'].addListener(listener);
    this.listeners.set('updated', listener);
  }

  onTabRemoved(callback: (tabId: number, removeInfo: any) => void): void {
    const api = getExtensionApi();
    if (!api || !api['tabs'] || !api['tabs']['onRemoved']) return;
    const listener = (tabId: number, removeInfo: any) => callback(tabId, removeInfo);
    api['tabs']['onRemoved'].addListener(listener);
    this.listeners.set('removed', listener);
  }

  onTabActivated(callback: (activeInfo: any) => void): void {
    const api = getExtensionApi();
    if (!api || !api['tabs'] || !api['tabs']['onActivated']) return;
    const listener = (activeInfo: any) => callback(activeInfo);
    api['tabs']['onActivated'].addListener(listener);
    this.listeners.set('activated', listener);
  }

  onTabMoved(callback: (tabId: number, moveInfo: any) => void): void {
    const api = getExtensionApi();
    if (!api || !api['tabs'] || !api['tabs']['onMoved']) return;
    const listener = (tabId: number, moveInfo: any) => callback(tabId, moveInfo);
    api['tabs']['onMoved'].addListener(listener);
    this.listeners.set('moved', listener);
  }

  removeAllListeners(): void {
    const api = getExtensionApi();
    if (!api || !api['tabs']) return;
    this.listeners.forEach((listener, event) => {
      try {
        switch (event) {
          case 'created':
            api['tabs']['onCreated'].removeListener(listener as any);
            break;
          case 'updated':
            api['tabs']['onUpdated'].removeListener(listener as any);
            break;
          case 'removed':
            api['tabs']['onRemoved'].removeListener(listener as any);
            break;
          case 'activated':
            api['tabs']['onActivated'].removeListener(listener as any);
            break;
          case 'moved':
            api['tabs']['onMoved'].removeListener(listener as any);
            break;
        }
      } catch (e) {
        // Ignore removal errors
      }
    });
    this.listeners.clear();
  }
}

// ============================================================================
// BROWSER WINDOW MANAGER
// ============================================================================

export class BrowserWindowManager {
  async getAllWindows(): Promise<any[]> {
    const api = getExtensionApi();
    if (!api || !api['windows']) return [];
    return api['windows'].getAll({ populate: true });
  }

  async getCurrentWindow(): Promise<any> {
    const api = getExtensionApi();
    if (!api || !api['windows']) return null;
    return api['windows'].getCurrent({ populate: true });
  }

  async createWindow(data: { url?: string; type?: any }): Promise<any> {
    const api = getExtensionApi();
    if (!api || !api['windows']) return null;
    return api['windows'].create(data);
  }

  async focusWindow(windowId: number): Promise<any> {
    const api = getExtensionApi();
    if (!api || !api['windows']) return null;
    return api['windows'].update(windowId, { focused: true });
  }

  onWindowCreated(callback: (window: any) => void): void {
    const api = getExtensionApi();
    if (!api || !api['windows'] || !api['windows']['onCreated']) return;
    api['windows']['onCreated'].addListener(callback);
  }

  onWindowRemoved(callback: (windowId: number) => void): void {
    const api = getExtensionApi();
    if (!api || !api['windows'] || !api['windows']['onRemoved']) return;
    api['windows']['onRemoved'].addListener(callback);
  }

  onWindowFocusChanged(callback: (windowId: number) => void): void {
    const api = getExtensionApi();
    if (!api || !api['windows'] || !api['windows']['onFocusChanged']) return;
    api['windows']['onFocusChanged'].addListener(callback);
  }
}

// ============================================================================
// BROWSER RUNTIME MANAGER
// ============================================================================

export class BrowserRuntimeManager {
  async sendMessage<T = any>(message: any): Promise<T> {
    const api = getExtensionApi();
    if (!api || !api['runtime'] || !api['runtime']['sendMessage'])
      throw new Error('Runtime API not available');
    return api['runtime'].sendMessage(message);
  }

  onMessage<T = any>(callback: (message: T, sender: any) => void | Promise<any>): void {
    const api = getExtensionApi();
    if (!api || !api['runtime'] || !api['runtime']['onMessage']) return;
    const listener = (message: any, sender: any, sendResponse: (response: any) => void) => {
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
    api['runtime']['onMessage'].addListener(listener as any);
  }

  onInstalled(callback: (details: any) => void): void {
    const api = getExtensionApi();
    if (!api || !api['runtime'] || !api['runtime']['onInstalled']) return;
    api['runtime']['onInstalled'].addListener(callback);
  }

  onStartup(callback: () => void): void {
    const api = getExtensionApi();
    if (!api || !api['runtime'] || !api['runtime']['onStartup']) return;
    api['runtime']['onStartup'].addListener(callback);
  }

  getManifest(): any {
    const api = getExtensionApi();
    if (!api || !api['runtime']) return {};
    return api['runtime'].getManifest();
  }

  getURL(path: string): string {
    const api = getExtensionApi();
    if (!api || !api['runtime']) return path;
    return api['runtime'].getURL(path);
  }
}

// ============================================================================
// BROWSER PERMISSIONS MANAGER
// ============================================================================

export class BrowserPermissionsManager {
  async request(permissions: any): Promise<boolean> {
    const api = getExtensionApi();
    if (!api || !api['permissions']) {
      console.warn('Permissions API not available');
      return false;
    }
    return api['permissions'].request(permissions);
  }

  async contains(permissions: any): Promise<boolean> {
    const api = getExtensionApi();
    if (!api || !api['permissions']) return false;
    return api['permissions'].contains(permissions);
  }

  async remove(permissions: any): Promise<boolean> {
    const api = getExtensionApi();
    if (!api || !api['permissions']) return false;
    return api['permissions'].remove(permissions);
  }

  onAdded(callback: (permissions: any) => void): void {
    const api = getExtensionApi();
    if (api && api['permissions'] && api['permissions']['onAdded']) {
      api['permissions']['onAdded'].addListener(callback);
    }
  }

  onRemoved(callback: (permissions: any) => void): void {
    const api = getExtensionApi();
    if (api && api['permissions'] && api['permissions']['onRemoved']) {
      api['permissions']['onRemoved'].addListener(callback);
    }
  }
}

// ============================================================================
// UNIFIED BROWSER API
// ============================================================================

export class BrowserAPI {
  public provider: BrowserStorageProvider;
  public tabs: BrowserTabManager;
  public windows: BrowserWindowManager;
  public runtime: BrowserRuntimeManager;
  public permissions: BrowserPermissionsManager;

  constructor(storageArea: 'local' | 'sync' | 'managed' = 'local') {
    this.provider = new BrowserStorageProvider(storageArea);
    this.tabs = new BrowserTabManager();
    this.windows = new BrowserWindowManager();
    this.runtime = new BrowserRuntimeManager();
    this.permissions = new BrowserPermissionsManager();
  }

  // Utility methods
  isExtensionContext(): boolean {
    const api = getExtensionApi();
    return typeof api !== 'undefined' && !!api['runtime'];
  }

  async getExtensionInfo() {
    if (!this.isExtensionContext()) {
      return null;
    }

    const api = getExtensionApi();
    const manifest = this.runtime.getManifest();
    return {
      name: manifest.name,
      version: manifest.version,
      id: api['runtime'].id,
    };
  }

  // Helper to convert browser tab to our Tab interface
  convertBrowserTab(browserTab: any, workspaceId: string): Partial<Tab> {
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
