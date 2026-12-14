// Core type definitions for the tag management system

// ============================================================================
// WORKSPACE TYPES
// ============================================================================

export interface Workspace {
  id: string;
  name: string;
  description?: string;
  color: string;
  icon?: string;
  isActive: boolean;
  isDefault: boolean;
  createdAt: Date;
  lastAccessed: Date;
  tabCount: number;
  tags?: string[]; // Explicitly associated tags
  settings: WorkspaceSettings;
}

export interface WorkspaceSettings {
  autoSuspendTabs: boolean;
  suspendAfterMinutes: number;
  excludePinnedFromSuspension: boolean;
  excludeMediaFromSuspension: boolean;
  defaultTagColor: string;
  showTabCount: boolean;
}

export interface CreateWorkspaceData {
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  tags?: string[];
  copyTabsFromCurrent?: boolean;
  settings?: Partial<WorkspaceSettings>;
}

export interface UpdateWorkspaceData {
  name?: string;
  description?: string;
  color?: string;
  icon?: string;
  tags?: string[];
  settings?: Partial<WorkspaceSettings>;
}

// ============================================================================
// TAB TYPES
// ============================================================================

export interface Tab {
  id: string;
  browserTabId?: number; // Browser's native tab ID (extension only)
  url: string;
  title: string;
  favicon?: string;
  workspaceId: string;
  isActive: boolean;
  isPinned: boolean;
  isSuspended: boolean;
  isAudible: boolean;
  lastAccessed: Date;
  createdAt: Date;
  metadata: TabMetadata;
  tags: string[]; // Array of tag IDs
}

export interface TabMetadata {
  domain: string;
  visitCount: number;
  timeSpent: number; // in milliseconds
  suspendedAt?: Date;
  originalTitle?: string; // Before suspension
  screenshots?: string[]; // Base64 encoded thumbnails
  notes?: string;
}

export interface TabState {
  workspaceId: string;
  tabs: Tab[];
  activeTabId?: string;
  lastSyncAt: Date;
}

export interface CreateTabData {
  url: string;
  title?: string;
  workspaceId: string;
  isPinned?: boolean;
  tags?: string[];
}

export interface UpdateTabData {
  title?: string;
  workspaceId?: string;
  isPinned?: boolean;
  tags?: string[];
  notes?: string;
}

// ============================================================================
// TAG TYPES
// ============================================================================

export interface Tag {
  id: string;
  name: string;
  color: string;
  description?: string;
  isSystemTag: boolean; // For auto-generated tags
  usageCount: number;
  createdAt: Date;
  lastUsed: Date;
}

export interface TagAssignment {
  tabId: string;
  tagId: string;
  assignedAt: Date;
  assignedBy: 'user' | 'auto'; // Manual vs automatic tagging
}

export interface CreateTagData {
  name: string;
  color?: string;
  description?: string;
}

// ============================================================================
// USER & SETTINGS TYPES
// ============================================================================

export interface UserSettings {
  theme: 'light' | 'dark' | 'system';
  compactMode: boolean;
  showFavicons: boolean;
  showTabCounts: boolean;
  defaultView: 'list' | 'grid' | 'kanban';
  keyboardShortcuts: KeyboardShortcuts;
  privacy: PrivacySettings;
  sync: SyncSettings;
}

export interface KeyboardShortcuts {
  switchWorkspace: string;
  newWorkspace: string;
  quickSearch: string;
  suspendTab: string;
  moveTabToWorkspace: string;
  toggleSidebar: string;
}

export interface PrivacySettings {
  collectAnalytics: boolean;
  shareUsageStats: boolean;
  allowCrashReports: boolean;
  storeTabThumbnails: boolean;
}

export interface SyncSettings {
  enabled: boolean;
  provider: 'local' | 'cloud'; // Cloud sync is premium feature
  autoSync: boolean;
  syncInterval: number; // in minutes
  conflictResolution: 'local' | 'remote' | 'ask';
}

// ============================================================================
// STORAGE & SYNC TYPES
// ============================================================================

export interface StorageProvider {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
  clear(): Promise<void>;
  getAll(): Promise<Record<string, unknown>>;
  onChanged?: (callback: (changes: StorageChange[]) => void) => void;
}

export interface StorageChange {
  key: string;
  oldValue?: unknown;
  newValue?: unknown;
}

export interface SyncState {
  lastSyncAt: Date;
  pendingOperations: SyncOperation[];
  conflictCount: number;
  isOnline: boolean;
}

export interface SyncOperation {
  id: string;
  type: 'create' | 'update' | 'delete';
  entityType: 'workspace' | 'tab' | 'tag';
  entityId: string;
  data: unknown;
  timestamp: Date;
  retry: number;
}

// ============================================================================
// SEARCH & FILTER TYPES
// ============================================================================

export interface SearchQuery {
  text?: string;
  workspaceIds?: string[];
  tagIds?: string[];
  domains?: string[];
  dateRange?: {
    start: Date;
    end: Date;
  };
  includeArchived?: boolean;
  sortBy?: 'relevance' | 'date' | 'title' | 'domain';
  sortOrder?: 'asc' | 'desc';
}

export interface SearchResult {
  tabs: Tab[];
  totalCount: number;
  facets: SearchFacets;
  suggestions: string[];
}

export interface SearchFacets {
  workspaces: Array<{ id: string; name: string; count: number }>;
  tags: Array<{ id: string; name: string; count: number }>;
  domains: Array<{ domain: string; count: number }>;
}

// ============================================================================
// API & ERROR TYPES
// ============================================================================

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: ApiError;
  metadata?: {
    timestamp: Date;
    requestId: string;
    version: string;
  };
}

export interface ApiError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  stack?: string;
}

// Common error codes
export const ERROR_CODES = {
  WORKSPACE_NOT_FOUND: 'WORKSPACE_NOT_FOUND',
  TAB_NOT_FOUND: 'TAB_NOT_FOUND',
  TAG_NOT_FOUND: 'TAG_NOT_FOUND',
  DUPLICATE_WORKSPACE: 'DUPLICATE_WORKSPACE',
  DUPLICATE_TAG: 'DUPLICATE_TAG',
  INVALID_URL: 'INVALID_URL',
  STORAGE_ERROR: 'STORAGE_ERROR',
  SYNC_ERROR: 'SYNC_ERROR',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  RATE_LIMITED: 'RATE_LIMITED',
  FEATURE_NOT_AVAILABLE: 'FEATURE_NOT_AVAILABLE', // For premium features
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

// ============================================================================
// DUPLICATE TAB PREVENTION TYPES (No Twins)
// ============================================================================

export type DedupeScope = 'all-windows' | 'current-window';

export type DedupeAction =
  | 'close-new-stay'
  | 'close-old-stay'
  | 'close-new-switch'
  | 'close-old-switch';

export type DedupeScopeMode = 'all-sites' | 'listed-sites-only';

/**
 * Which URL pieces factor into duplicate comparison. Each flag independently
 * "ignores" (drops) that piece before comparing — e.g. ignorePath treats
 * every path on a domain as the same page; ignoreQueryString treats
 * ?a=1 and ?a=2 as the same page. Hostname is always compared.
 */
export interface UrlMatchStrategy {
  ignorePath: boolean;
  ignoreQueryString: boolean;
  ignoreHash: boolean;
}

export interface DedupeRule {
  id: string;
  /** Hostname (e.g. "mail.google.com") or hostname+path prefix (e.g. "docs.google.com/document") this rule applies to. */
  pattern: string;
  /** Explicit per-site override: prevent duplicates here, or allow them, regardless of scopeMode's default for unlisted sites. */
  preventDuplicates: boolean;
  /** Per-site override of the default duplicate action. */
  action?: DedupeAction;
  /** Per-site override of the default URL match strategy. */
  matchStrategy?: UrlMatchStrategy;
  createdAt: Date;
}

export interface DedupeSettings {
  enabled: boolean;
  scope: DedupeScope;
  scopeMode: DedupeScopeMode;
  defaultAction: DedupeAction;
  defaultMatchStrategy: UrlMatchStrategy;
  /** Best-effort: skip prevention when a new tab looks like Chrome's native "Duplicate tab" action. */
  respectNativeDuplicate: boolean;
  /**
   * In 'all-sites' mode, rules are exceptions (duplicates allowed there).
   * In 'listed-sites-only' mode, rules are the monitored list (duplicates only prevented there).
   */
  rules: DedupeRule[];
}

export interface DedupeStats {
  duplicatesPrevented: number;
  domainCounts: Record<string, number>;
  lastResetAt: Date;
}

export interface DedupeActivityEntry {
  id: string;
  domain: string;
  url: string;
  action: DedupeAction;
  timestamp: Date;
}

// ============================================================================
// UTILITY TYPES
// ============================================================================

export type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

export type RequiredKeys<T, K extends keyof T> = T & Required<Pick<T, K>>;

export type OptionalKeys<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;

// Event types for pub/sub system
export interface SystemEvent {
  type: string;
  payload: unknown;
  timestamp: Date;
  source: 'extension' | 'web';
}

export interface WorkspaceEvent extends SystemEvent {
  type: 'workspace:created' | 'workspace:updated' | 'workspace:deleted' | 'workspace:switched';
  payload: {
    workspaceId: string;
    workspace?: Workspace;
  };
}

export interface TabEvent extends SystemEvent {
  type: 'tab:created' | 'tab:updated' | 'tab:deleted' | 'tab:suspended' | 'tab:moved';
  payload: {
    tabId: string;
    tab?: Tab;
    fromWorkspace?: string;
    toWorkspace?: string;
  };
}

export interface TagEvent extends SystemEvent {
  type: 'tag:created' | 'tag:updated' | 'tag:deleted' | 'tag:assigned' | 'tag:unassigned';
  payload: {
    tagId: string;
    tag?: Tag;
    tabId?: string;
  };
}
