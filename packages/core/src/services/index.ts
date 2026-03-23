// Core service classes for the tag management system

import {
  Workspace,
  WorkspaceSettings,
  CreateWorkspaceData,
  UpdateWorkspaceData,
  Tab,
  TabState,
  CreateTabData,
  UpdateTabData,
  Tag,
  CreateTagData,
  SearchQuery,
  SearchResult,
  SearchFacets,
  StorageProvider,
  ApiResponse,
  ApiError,
  ERROR_CODES,
  SystemEvent,
  WorkspaceEvent,
  TabEvent,
  TagEvent,
} from '../types/index.js';

// ============================================================================
// EVENT EMITTER BASE CLASS
// ============================================================================

type EventCallback<T = unknown> = (data: T) => void;

class EventEmitter {
  private listeners: Map<string, EventCallback[]> = new Map();

  on<T>(event: string, callback: EventCallback<T>): void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event)!.push(callback as EventCallback);
  }

  off<T>(event: string, callback: EventCallback<T>): void {
    const callbacks = this.listeners.get(event);
    if (callbacks) {
      const index = callbacks.indexOf(callback as EventCallback);
      if (index > -1) {
        callbacks.splice(index, 1);
      }
    }
  }

  emit<T>(event: string, data: T): void {
    const callbacks = this.listeners.get(event);
    if (callbacks) {
      callbacks.forEach(callback => callback(data));
    }
  }

  removeAllListeners(event?: string): void {
    if (event) {
      this.listeners.delete(event);
    } else {
      this.listeners.clear();
    }
  }
}

// ============================================================================
// WORKSPACE SERVICE
// ============================================================================

export class WorkspaceService extends EventEmitter {
  private provider: StorageProvider;
  private workspaces: Map<string, Workspace> = new Map();
  private activeWorkspaceId: string | null = null;

  constructor(provider: StorageProvider) {
    super();
    this.provider = provider;
  }

  async initialize(): Promise<void> {
    try {
      const workspacesData = await this.provider.get<Record<string, Workspace>>('workspaces');
      const activeId = await this.provider.get<string>('activeWorkspaceId');
      
      if (workspacesData) {
        Object.values(workspacesData).forEach(workspace => {
          this.workspaces.set(workspace.id, workspace);
        });
      }
      
      this.activeWorkspaceId = activeId;
      
      // Create default workspace if none exist
      if (this.workspaces.size === 0) {
        await this.createDefaultWorkspace();
      }
    } catch (error) {
      console.error('Failed to initialize WorkspaceService:', error);
      await this.createDefaultWorkspace();
    }
  }

  async createWorkspace(data: CreateWorkspaceData): Promise<ApiResponse<Workspace>> {
    try {
      // Check for duplicate names
      const existingWorkspace = Array.from(this.workspaces.values())
        .find(w => w.name.toLowerCase() === data.name.toLowerCase());
      
      if (existingWorkspace) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.DUPLICATE_WORKSPACE,
            message: `Workspace with name "${data.name}" already exists`,
          },
        };
      }

      const now = new Date();
      const workspace: Workspace = {
        id: this.generateId(),
        name: data.name,
        description: data.description,
        color: data.color || this.getRandomColor(),
        icon: data.icon,
        isActive: false,
        isDefault: false,
        createdAt: now,
        lastAccessed: now,
        tabCount: 0,
        settings: {
          autoSuspendTabs: true,
          suspendAfterMinutes: 30,
          excludePinnedFromSuspension: true,
          excludeMediaFromSuspension: true,
          defaultTagColor: '#6366f1',
          showTabCount: true,
          ...data.settings,
        },
      };

      this.workspaces.set(workspace.id, workspace);
      await this.saveWorkspaces();

      this.emit<WorkspaceEvent>('workspace:created', {
        type: 'workspace:created',
        payload: { workspaceId: workspace.id, workspace },
        timestamp: now,
        source: 'extension',
      });

      return { success: true, data: workspace };
    } catch (error) {
      return this.handleError('Failed to create workspace', error);
    }
  }

  async updateWorkspace(id: string, data: UpdateWorkspaceData): Promise<ApiResponse<Workspace>> {
    try {
      const workspace = this.workspaces.get(id);
      if (!workspace) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.WORKSPACE_NOT_FOUND,
            message: `Workspace with id "${id}" not found`,
          },
        };
      }

      const updatedWorkspace: Workspace = {
        ...workspace,
        ...data,
        settings: data.settings ? { ...workspace.settings, ...data.settings } : workspace.settings,
      };

      this.workspaces.set(id, updatedWorkspace);
      await this.saveWorkspaces();

      this.emit<WorkspaceEvent>('workspace:updated', {
        type: 'workspace:updated',
        payload: { workspaceId: id, workspace: updatedWorkspace },
        timestamp: new Date(),
        source: 'extension',
      });

      return { success: true, data: updatedWorkspace };
    } catch (error) {
      return this.handleError('Failed to update workspace', error);
    }
  }

  async deleteWorkspace(id: string): Promise<ApiResponse<void>> {
    try {
      const workspace = this.workspaces.get(id);
      if (!workspace) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.WORKSPACE_NOT_FOUND,
            message: `Workspace with id "${id}" not found`,
          },
        };
      }

      if (workspace.isDefault) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.PERMISSION_DENIED,
            message: 'Cannot delete the default workspace',
          },
        };
      }

      this.workspaces.delete(id);
      await this.saveWorkspaces();

      // Switch to default workspace if this was active
      if (this.activeWorkspaceId === id) {
        const defaultWorkspace = this.getDefaultWorkspace();
        if (defaultWorkspace) {
          await this.switchWorkspace(defaultWorkspace.id);
        }
      }

      this.emit<WorkspaceEvent>('workspace:deleted', {
        type: 'workspace:deleted',
        payload: { workspaceId: id },
        timestamp: new Date(),
        source: 'extension',
      });

      return { success: true };
    } catch (error) {
      return this.handleError('Failed to delete workspace', error);
    }
  }

  async switchWorkspace(id: string): Promise<ApiResponse<Workspace>> {
    try {
      const workspace = this.workspaces.get(id);
      if (!workspace) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.WORKSPACE_NOT_FOUND,
            message: `Workspace with id "${id}" not found`,
          },
        };
      }

      // Update previous active workspace
      if (this.activeWorkspaceId) {
        const prevWorkspace = this.workspaces.get(this.activeWorkspaceId);
        if (prevWorkspace) {
          prevWorkspace.isActive = false;
        }
      }

      // Update new active workspace
      workspace.isActive = true;
      workspace.lastAccessed = new Date();
      this.activeWorkspaceId = id;

      await this.saveWorkspaces();
      await this.provider.set('activeWorkspaceId', id);

      this.emit<WorkspaceEvent>('workspace:switched', {
        type: 'workspace:switched',
        payload: { workspaceId: id, workspace },
        timestamp: new Date(),
        source: 'extension',
      });

      return { success: true, data: workspace };
    } catch (error) {
      return this.handleError('Failed to switch workspace', error);
    }
  }

  getWorkspace(id: string): Workspace | null {
    return this.workspaces.get(id) || null;
  }

  getAllWorkspaces(): Workspace[] {
    return Array.from(this.workspaces.values())
      .sort((a, b) => {
        if (a.isDefault) return -1;
        if (b.isDefault) return 1;
        return b.lastAccessed.getTime() - a.lastAccessed.getTime();
      });
  }

  getActiveWorkspace(): Workspace | null {
    return this.activeWorkspaceId ? this.workspaces.get(this.activeWorkspaceId) || null : null;
  }

  getDefaultWorkspace(): Workspace | null {
    return Array.from(this.workspaces.values()).find(w => w.isDefault) || null;
  }

  private async createDefaultWorkspace(): Promise<void> {
    const defaultWorkspace: Workspace = {
      id: 'default',
      name: 'General',
      description: 'Default workspace for general browsing',
      color: '#6366f1',
      isActive: true,
      isDefault: true,
      createdAt: new Date(),
      lastAccessed: new Date(),
      tabCount: 0,
      settings: {
        autoSuspendTabs: true,
        suspendAfterMinutes: 30,
        excludePinnedFromSuspension: true,
        excludeMediaFromSuspension: true,
        defaultTagColor: '#6366f1',
        showTabCount: true,
      },
    };

    this.workspaces.set(defaultWorkspace.id, defaultWorkspace);
    this.activeWorkspaceId = defaultWorkspace.id;
    await this.saveWorkspaces();
    await this.provider.set('activeWorkspaceId', defaultWorkspace.id);
  }

  private async saveWorkspaces(): Promise<void> {
    const workspacesData = Object.fromEntries(this.workspaces.entries());
    await this.provider.set('workspaces', workspacesData);
  }

  private generateId(): string {
    return `ws_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private getRandomColor(): string {
    const colors = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];
    return colors[Math.floor(Math.random() * colors.length)];
  }

  private handleError(message: string, error: unknown): ApiResponse<never> {
    console.error(message, error);
    return {
      success: false,
      error: {
        code: ERROR_CODES.STORAGE_ERROR,
        message,
        details: { originalError: error },
      },
    };
  }
}

// ============================================================================
// TAB MANAGER
// ============================================================================

export class TabManager extends EventEmitter {
  private provider: StorageProvider;
  private tabs: Map<string, Tab> = new Map();
  private workspaceService: WorkspaceService;
  private suspensionTimers: Map<string, NodeJS.Timeout> = new Map();

  constructor(provider: StorageProvider, workspaceService: WorkspaceService) {
    super();
    this.provider = provider;
    this.workspaceService = workspaceService;
  }

  async initialize(): Promise<void> {
    try {
      const tabsData = await this.provider.get<Record<string, Tab>>('tabs');
      if (tabsData) {
        Object.values(tabsData).forEach(tab => {
          this.tabs.set(tab.id, tab);
          this.setupSuspensionTimer(tab);
        });
      }
    } catch (error) {
      console.error('Failed to initialize TabManager:', error);
    }
  }

  async createTab(data: CreateTabData): Promise<ApiResponse<Tab>> {
    try {
      // Validate workspace exists
      const workspace = this.workspaceService.getWorkspace(data.workspaceId);
      if (!workspace) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.WORKSPACE_NOT_FOUND,
            message: `Workspace with id "${data.workspaceId}" not found`,
          },
        };
      }

      const now = new Date();
      const tab: Tab = {
        id: this.generateId(),
        browserTabId: undefined,
        url: data.url,
        title: data.title || this.extractTitleFromUrl(data.url),
        favicon: undefined,
        workspaceId: data.workspaceId,
        isActive: false,
        isPinned: data.isPinned || false,
        isSuspended: false,
        isAudible: false,
        lastAccessed: now,
        createdAt: now,
        metadata: {
          domain: this.extractDomain(data.url),
          visitCount: 1,
          timeSpent: 0,
        },
        tags: data.tags || [],
      };

      this.tabs.set(tab.id, tab);
      await this.saveTabs();
      this.setupSuspensionTimer(tab);

      this.emit<TabEvent>('tab:created', {
        type: 'tab:created',
        payload: { tabId: tab.id, tab },
        timestamp: now,
        source: 'extension',
      });

      return { success: true, data: tab };
    } catch (error) {
      return this.handleError('Failed to create tab', error);
    }
  }

  async updateTab(id: string, data: UpdateTabData): Promise<ApiResponse<Tab>> {
    try {
      const tab = this.tabs.get(id);
      if (!tab) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.TAB_NOT_FOUND,
            message: `Tab with id "${id}" not found`,
          },
        };
      }

      const fromWorkspace = tab.workspaceId;
      const updatedTab: Tab = {
        ...tab,
        ...data,
        metadata: {
          ...tab.metadata,
          ...data.notes && { notes: data.notes },
        },
      };

      this.tabs.set(id, updatedTab);
      await this.saveTabs();

      // Handle workspace change
      if (data.workspaceId && data.workspaceId !== fromWorkspace) {
        this.emit<TabEvent>('tab:moved', {
          type: 'tab:moved',
          payload: { 
            tabId: id, 
            tab: updatedTab, 
            fromWorkspace, 
            toWorkspace: data.workspaceId 
          },
          timestamp: new Date(),
          source: 'extension',
        });
      } else {
        this.emit<TabEvent>('tab:updated', {
          type: 'tab:updated',
          payload: { tabId: id, tab: updatedTab },
          timestamp: new Date(),
          source: 'extension',
        });
      }

      return { success: true, data: updatedTab };
    } catch (error) {
      return this.handleError('Failed to update tab', error);
    }
  }

  async deleteTab(id: string): Promise<ApiResponse<void>> {
    try {
      const tab = this.tabs.get(id);
      if (!tab) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.TAB_NOT_FOUND,
            message: `Tab with id "${id}" not found`,
          },
        };
      }

      this.tabs.delete(id);
      this.clearSuspensionTimer(id);
      await this.saveTabs();

      this.emit<TabEvent>('tab:deleted', {
        type: 'tab:deleted',
        payload: { tabId: id },
        timestamp: new Date(),
        source: 'extension',
      });

      return { success: true };
    } catch (error) {
      return this.handleError('Failed to delete tab', error);
    }
  }

  async moveTabToWorkspace(tabId: string, workspaceId: string): Promise<ApiResponse<Tab>> {
    return this.updateTab(tabId, { workspaceId });
  }

  async suspendTab(id: string): Promise<ApiResponse<Tab>> {
    try {
      const tab = this.tabs.get(id);
      if (!tab || tab.isSuspended) {
        return { success: false, error: { code: ERROR_CODES.TAB_NOT_FOUND, message: 'Tab not found or already suspended' } };
      }

      const suspendedTab: Tab = {
        ...tab,
        isSuspended: true,
        metadata: {
          ...tab.metadata,
          suspendedAt: new Date(),
          originalTitle: tab.title,
        },
      };

      this.tabs.set(id, suspendedTab);
      await this.saveTabs();
      this.clearSuspensionTimer(id);

      this.emit<TabEvent>('tab:suspended', {
        type: 'tab:suspended',
        payload: { tabId: id, tab: suspendedTab },
        timestamp: new Date(),
        source: 'extension',
      });

      return { success: true, data: suspendedTab };
    } catch (error) {
      return this.handleError('Failed to suspend tab', error);
    }
  }

  async restoreTab(id: string): Promise<ApiResponse<Tab>> {
    try {
      const tab = this.tabs.get(id);
      if (!tab || !tab.isSuspended) {
        return { success: false, error: { code: ERROR_CODES.TAB_NOT_FOUND, message: 'Tab not found or not suspended' } };
      }

      const restoredTab: Tab = {
        ...tab,
        isSuspended: false,
        title: tab.metadata.originalTitle || tab.title,
        lastAccessed: new Date(),
        metadata: {
          ...tab.metadata,
          suspendedAt: undefined,
          originalTitle: undefined,
        },
      };

      this.tabs.set(id, restoredTab);
      await this.saveTabs();
      this.setupSuspensionTimer(restoredTab);

      return { success: true, data: restoredTab };
    } catch (error) {
      return this.handleError('Failed to restore tab', error);
    }
  }

  getTab(id: string): Tab | null {
    return this.tabs.get(id) || null;
  }

  getTabsByWorkspace(workspaceId: string): Tab[] {
    return Array.from(this.tabs.values())
      .filter(tab => tab.workspaceId === workspaceId)
      .sort((a, b) => b.lastAccessed.getTime() - a.lastAccessed.getTime());
  }

  getAllTabs(): Tab[] {
    return Array.from(this.tabs.values());
  }

  private setupSuspensionTimer(tab: Tab): void {
    if (tab.isSuspended || tab.isPinned || tab.isAudible) return;

    const workspace = this.workspaceService.getWorkspace(tab.workspaceId);
    if (!workspace?.settings.autoSuspendTabs) return;

    if (workspace.settings.excludePinnedFromSuspension && tab.isPinned) return;
    if (workspace.settings.excludeMediaFromSuspension && tab.isAudible) return;

    const suspendAfter = workspace.settings.suspendAfterMinutes * 60 * 1000;
    const timeSinceLastAccess = Date.now() - tab.lastAccessed.getTime();
    const remainingTime = Math.max(0, suspendAfter - timeSinceLastAccess);

    const timer = setTimeout(() => {
      this.suspendTab(tab.id);
    }, remainingTime);

    this.suspensionTimers.set(tab.id, timer);
  }

  private clearSuspensionTimer(tabId: string): void {
    const timer = this.suspensionTimers.get(tabId);
    if (timer) {
      clearTimeout(timer);
      this.suspensionTimers.delete(tabId);
    }
  }

  private async saveTabs(): Promise<void> {
    const tabsData = Object.fromEntries(this.tabs.entries());
    await this.provider.set('tabs', tabsData);
  }

  private generateId(): string {
    return `tab_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private extractTitleFromUrl(url: string): string {
    try {
      const urlObj = new URL(url);
      return urlObj.hostname + urlObj.pathname;
    } catch {
      return url;
    }
  }

  private extractDomain(url: string): string {
    try {
      return new URL(url).hostname;
    } catch {
      return 'unknown';
    }
  }

  private handleError(message: string, error: unknown): ApiResponse<never> {
    console.error(message, error);
    return {
      success: false,
      error: {
        code: ERROR_CODES.STORAGE_ERROR,
        message,
        details: { originalError: error },
      },
    };
  }
}

// ============================================================================
// TAG SERVICE
// ============================================================================

export class TagService extends EventEmitter {
  private provider: StorageProvider;
  private tags: Map<string, Tag> = new Map();

  constructor(provider: StorageProvider) {
    super();
    this.provider = provider;
  }

  async initialize(): Promise<void> {
    try {
      const tagsData = await this.provider.get<Record<string, Tag>>('tags');
      if (tagsData) {
        Object.values(tagsData).forEach(tag => {
          this.tags.set(tag.id, tag);
        });
      }
    } catch (error) {
      console.error('Failed to initialize TagService:', error);
    }
  }

  async createTag(data: CreateTagData): Promise<ApiResponse<Tag>> {
    try {
      // Check for duplicate names
      const existingTag = Array.from(this.tags.values())
        .find(t => t.name.toLowerCase() === data.name.toLowerCase());
      
      if (existingTag) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.DUPLICATE_TAG,
            message: `Tag with name "${data.name}" already exists`,
          },
        };
      }

      const now = new Date();
      const tag: Tag = {
        id: this.generateId(),
        name: data.name,
        color: data.color || this.getRandomColor(),
        description: data.description,
        isSystemTag: false,
        usageCount: 0,
        createdAt: now,
        lastUsed: now,
      };

      this.tags.set(tag.id, tag);
      await this.saveTags();

      this.emit<TagEvent>('tag:created', {
        type: 'tag:created',
        payload: { tagId: tag.id, tag },
        timestamp: now,
        source: 'extension',
      });

      return { success: true, data: tag };
    } catch (error) {
      return this.handleError('Failed to create tag', error);
    }
  }

  async deleteTag(id: string): Promise<ApiResponse<void>> {
    try {
      const tag = this.tags.get(id);
      if (!tag) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.TAG_NOT_FOUND,
            message: `Tag with id "${id}" not found`,
          },
        };
      }

      this.tags.delete(id);
      await this.saveTags();

      this.emit<TagEvent>('tag:deleted', {
        type: 'tag:deleted',
        payload: { tagId: id },
        timestamp: new Date(),
        source: 'extension',
      });

      return { success: true };
    } catch (error) {
      return this.handleError('Failed to delete tag', error);
    }
  }

  async assignTagToTab(tagId: string, tabId: string): Promise<ApiResponse<void>> {
    try {
      const tag = this.tags.get(tagId);
      if (!tag) {
        return {
          success: false,
          error: {
            code: ERROR_CODES.TAG_NOT_FOUND,
            message: `Tag with id "${tagId}" not found`,
          },
        };
      }

      // Update tag usage
      tag.usageCount++;
      tag.lastUsed = new Date();
      this.tags.set(tagId, tag);
      await this.saveTags();

      this.emit<TagEvent>('tag:assigned', {
        type: 'tag:assigned',
        payload: { tagId, tabId },
        timestamp: new Date(),
        source: 'extension',
      });

      return { success: true };
    } catch (error) {
      return this.handleError('Failed to assign tag', error);
    }
  }

  getTag(id: string): Tag | null {
    return this.tags.get(id) || null;
  }

  getAllTags(): Tag[] {
    return Array.from(this.tags.values())
      .sort((a, b) => b.usageCount - a.usageCount);
  }

  getPopularTags(limit: number = 10): Tag[] {
    return this.getAllTags().slice(0, limit);
  }

  searchTags(query: string): Tag[] {
    const normalizedQuery = query.toLowerCase();
    return Array.from(this.tags.values())
      .filter(tag => 
        tag.name.toLowerCase().includes(normalizedQuery) ||
        tag.description?.toLowerCase().includes(normalizedQuery)
      )
      .sort((a, b) => b.usageCount - a.usageCount);
  }

  private async saveTags(): Promise<void> {
    const tagsData = Object.fromEntries(this.tags.entries());
    await this.provider.set('tags', tagsData);
  }

  private generateId(): string {
    return `tag_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  private getRandomColor(): string {
    const colors = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];
    return colors[Math.floor(Math.random() * colors.length)];
  }

  private handleError(message: string, error: unknown): ApiResponse<never> {
    console.error(message, error);
    return {
      success: false,
      error: {
        code: ERROR_CODES.STORAGE_ERROR,
        message,
        details: { originalError: error },
      },
    };
  }
}

export * from './extension-service.js';

// ============================================================================
// SEARCH SERVICE
// ============================================================================

export class SearchService {
  private tabManager: TabManager;
  private tagService: TagService;
  private workspaceService: WorkspaceService;

  constructor(
    tabManager: TabManager,
    tagService: TagService,
    workspaceService: WorkspaceService
  ) {
    this.tabManager = tabManager;
    this.tagService = tagService;
    this.workspaceService = workspaceService;
  }

  async search(query: SearchQuery): Promise<SearchResult> {
    let tabs = this.tabManager.getAllTabs();

    // Filter by workspace
    if (query.workspaceIds?.length) {
      tabs = tabs.filter(tab => query.workspaceIds!.includes(tab.workspaceId));
    }

    // Filter by tags
    if (query.tagIds?.length) {
      tabs = tabs.filter(tab => 
        query.tagIds!.some(tagId => tab.tags.includes(tagId))
      );
    }

    // Filter by domains
    if (query.domains?.length) {
      tabs = tabs.filter(tab => 
        query.domains!.includes(tab.metadata.domain)
      );
    }

    // Filter by date range
    if (query.dateRange) {
      tabs = tabs.filter(tab => 
        tab.createdAt >= query.dateRange!.start &&
        tab.createdAt <= query.dateRange!.end
      );
    }

    // Text search
    if (query.text) {
      const normalizedQuery = query.text.toLowerCase();
      tabs = tabs.filter(tab => 
        tab.title.toLowerCase().includes(normalizedQuery) ||
        tab.url.toLowerCase().includes(normalizedQuery) ||
        tab.metadata.domain.toLowerCase().includes(normalizedQuery)
      );
    }

    // Sort results
    const sortBy = query.sortBy || 'relevance';
    const sortOrder = query.sortOrder || 'desc';
    
    tabs.sort((a, b) => {
      let comparison = 0;
      
      switch (sortBy) {
        case 'date':
          comparison = a.lastAccessed.getTime() - b.lastAccessed.getTime();
          break;
        case 'title':
          comparison = a.title.localeCompare(b.title);
          break;
        case 'domain':
          comparison = a.metadata.domain.localeCompare(b.metadata.domain);
          break;
        case 'relevance':
        default:
          // Score based on visit count and recency
          const aScore = a.metadata.visitCount + (Date.now() - a.lastAccessed.getTime()) / 86400000;
          const bScore = b.metadata.visitCount + (Date.now() - b.lastAccessed.getTime()) / 86400000;
          comparison = aScore - bScore;
          break;
      }
      
      return sortOrder === 'asc' ? comparison : -comparison;
    });

    // Generate facets
    const facets = this.generateFacets(tabs);

    return {
      tabs,
      totalCount: tabs.length,
      facets,
      suggestions: this.generateSuggestions(query.text || ''),
    };
  }

  private generateFacets(tabs: Tab[]): SearchFacets {
    const workspaceCounts = new Map<string, number>();
    const tagCounts = new Map<string, number>();
    const domainCounts = new Map<string, number>();

    tabs.forEach(tab => {
      // Workspace facets
      workspaceCounts.set(tab.workspaceId, (workspaceCounts.get(tab.workspaceId) || 0) + 1);
      
      // Tag facets
      tab.tags.forEach(tagId => {
        tagCounts.set(tagId, (tagCounts.get(tagId) || 0) + 1);
      });
      
      // Domain facets
      domainCounts.set(tab.metadata.domain, (domainCounts.get(tab.metadata.domain) || 0) + 1);
    });

    return {
      workspaces: Array.from(workspaceCounts.entries()).map(([id, count]) => {
        const workspace = this.workspaceService.getWorkspace(id);
        return { id, name: workspace?.name || 'Unknown', count };
      }),
      tags: Array.from(tagCounts.entries()).map(([id, count]) => {
        const tag = this.tagService.getTag(id);
        return { id, name: tag?.name || 'Unknown', count };
      }),
      domains: Array.from(domainCounts.entries()).map(([domain, count]) => ({ domain, count })),
    };
  }

  private generateSuggestions(query: string): string[] {
    if (!query) return [];
    
    const suggestions: string[] = [];
    const normalizedQuery = query.toLowerCase();
    
    // Tag suggestions
    const matchingTags = this.tagService.searchTags(query).slice(0, 3);
    suggestions.push(...matchingTags.map(tag => tag.name));
    
    // Domain suggestions based on popular domains
    const allTabs = this.tabManager.getAllTabs();
    const domainCounts = new Map<string, number>();
    
    allTabs.forEach(tab => {
      if (tab.metadata.domain.toLowerCase().includes(normalizedQuery)) {
        domainCounts.set(tab.metadata.domain, (domainCounts.get(tab.metadata.domain) || 0) + 1);
      }
    });
    
    const topDomains = Array.from(domainCounts.entries())
      .sort(([,a], [,b]) => b - a)
      .slice(0, 2)
      .map(([domain]) => domain);
    
    suggestions.push(...topDomains);
    
    return suggestions.slice(0, 5);
  }
}


// Export additional utilities
export { EventEmitter };

// Re-export types for convenience
export type {
  Workspace,
  Tab,
  Tag,
  SearchQuery,
  SearchResult,
  StorageProvider,
  ApiResponse,
} from '../types/index.js';
