// Test data factories using Faker.js

import { faker } from '@faker-js/faker';
import type {
  Workspace,
  WorkspaceSettings,
  CreateWorkspaceData,
  Tab,
  TabMetadata,
  CreateTabData,
  Tag,
  CreateTagData,
  SearchQuery,
} from '../types/index.js';

// ============================================================================
// WORKSPACE FACTORIES
// ============================================================================

export function createMockWorkspaceSettings(overrides?: Partial<WorkspaceSettings>): WorkspaceSettings {
  return {
    autoSuspendTabs: faker.datatype.boolean(),
    suspendAfterMinutes: faker.number.int({ min: 5, max: 120 }),
    excludePinnedFromSuspension: faker.datatype.boolean(),
    excludeMediaFromSuspension: faker.datatype.boolean(),
    defaultTagColor: faker.color.rgb(),
    showTabCount: faker.datatype.boolean(),
    ...overrides,
  };
}

export function createMockWorkspace(overrides?: Partial<Workspace>): Workspace {
  const now = new Date();
  return {
    id: faker.string.uuid(),
    name: faker.company.name(),
    description: faker.lorem.sentence(),
    color: faker.color.rgb(),
    icon: faker.helpers.arrayElement(['🏠', '💼', '🎓', '🎮', '📚', '⚡']),
    isActive: faker.datatype.boolean(),
    isDefault: false,
    createdAt: faker.date.past(),
    lastAccessed: faker.date.recent(),
    tabCount: faker.number.int({ min: 0, max: 50 }),
    settings: createMockWorkspaceSettings(),
    ...overrides,
  };
}

export function createMockCreateWorkspaceData(overrides?: Partial<CreateWorkspaceData>): CreateWorkspaceData {
  return {
    name: faker.company.name(),
    description: faker.lorem.sentence(),
    color: faker.color.rgb(),
    icon: faker.helpers.arrayElement(['🏠', '💼', '🎓']),
    copyTabsFromCurrent: faker.datatype.boolean(),
    settings: createMockWorkspaceSettings(),
    ...overrides,
  };
}

// ============================================================================
// TAB FACTORIES
// ============================================================================

export function createMockTabMetadata(overrides?: Partial<TabMetadata>): TabMetadata {
  const url = faker.internet.url();
  return {
    domain: new URL(url).hostname,
    visitCount: faker.number.int({ min: 1, max: 100 }),
    timeSpent: faker.number.int({ min: 1000, max: 3600000 }),
    suspendedAt: faker.datatype.boolean() ? faker.date.recent() : undefined,
    originalTitle: faker.lorem.words(3),
    screenshots: [],
    notes: faker.lorem.paragraph(),
    ...overrides,
  };
}

export function createMockTab(overrides?: Partial<Tab>): Tab {
  const url = faker.internet.url();
  return {
    id: faker.string.uuid(),
    browserTabId: faker.number.int({ min: 1, max: 1000 }),
    url,
    title: faker.lorem.words(3),
    favicon: faker.image.url(),
    workspaceId: faker.string.uuid(),
    isActive: faker.datatype.boolean(),
    isPinned: faker.datatype.boolean(),
    isSuspended: faker.datatype.boolean(),
    isAudible: faker.datatype.boolean(),
    lastAccessed: faker.date.recent(),
    createdAt: faker.date.past(),
    metadata: createMockTabMetadata(),
    tags: faker.helpers.arrayElements([
      faker.string.uuid(),
      faker.string.uuid(),
      faker.string.uuid(),
    ], { min: 0, max: 3 }),
    ...overrides,
  };
}

export function createMockCreateTabData(overrides?: Partial<CreateTabData>): CreateTabData {
  return {
    url: faker.internet.url(),
    title: faker.lorem.words(3),
    workspaceId: faker.string.uuid(),
    isPinned: faker.datatype.boolean(),
    tags: [faker.string.uuid()],
    ...overrides,
  };
}

// ============================================================================
// TAG FACTORIES
// ============================================================================

export function createMockTag(overrides?: Partial<Tag>): Tag {
  return {
    id: faker.string.uuid(),
    name: faker.word.noun(),
    color: faker.color.rgb(),
    description: faker.lorem.sentence(),
    isSystemTag: faker.datatype.boolean(),
    usageCount: faker.number.int({ min: 0, max: 100 }),
    createdAt: faker.date.past(),
    lastUsed: faker.date.recent(),
    ...overrides,
  };
}

export function createMockCreateTagData(overrides?: Partial<CreateTagData>): CreateTagData {
  return {
    name: faker.word.noun(),
    color: faker.color.rgb(),
    description: faker.lorem.sentence(),
    ...overrides,
  };
}

// ============================================================================
// SEARCH FACTORIES
// ============================================================================

export function createMockSearchQuery(overrides?: Partial<SearchQuery>): SearchQuery {
  return {
    text: faker.lorem.words(2),
    workspaceIds: faker.helpers.arrayElements([
      faker.string.uuid(),
      faker.string.uuid(),
    ], { min: 0, max: 2 }),
    tagIds: faker.helpers.arrayElements([
      faker.string.uuid(),
      faker.string.uuid(),
    ], { min: 0, max: 2 }),
    domains: faker.helpers.arrayElements([
      'github.com',
      'stackoverflow.com',
      'google.com',
    ], { min: 0, max: 2 }),
    dateRange: faker.datatype.boolean() ? {
      start: faker.date.past(),
      end: faker.date.recent(),
    } : undefined,
    includeArchived: faker.datatype.boolean(),
    sortBy: faker.helpers.arrayElement(['relevance', 'date', 'title', 'domain']),
    sortOrder: faker.helpers.arrayElement(['asc', 'desc']),
    ...overrides,
  };
}

// ============================================================================
// BROWSER TAB FACTORIES (for browser API mocking)
// ============================================================================

export function createMockBrowserTab(overrides?: any): any {
  const url = faker.internet.url();
  return {
    id: faker.number.int({ min: 1, max: 1000 }),
    url,
    title: faker.lorem.words(3),
    favIconUrl: faker.image.url(),
    active: faker.datatype.boolean(),
    pinned: faker.datatype.boolean(),
    audible: faker.datatype.boolean(),
    windowId: faker.number.int({ min: 1, max: 10 }),
    index: faker.number.int({ min: 0, max: 20 }),
    ...overrides,
  };
}

// ============================================================================
// UTILITY FACTORIES
// ============================================================================

export function createMockStorageData(): Record<string, any> {
  return {
    workspaces: faker.helpers.arrayElements([
      createMockWorkspace(),
      createMockWorkspace(),
      createMockWorkspace(),
    ]),
    tabs: faker.helpers.arrayElements([
      createMockTab(),
      createMockTab(),
      createMockTab(),
    ]),
    tags: faker.helpers.arrayElements([
      createMockTag(),
      createMockTag(),
    ]),
    activeWorkspaceId: faker.string.uuid(),
  };
}

export function createMockError(message?: string): Error {
  return new Error(message || faker.lorem.sentence());
}

// ============================================================================
// ARRAY HELPERS
// ============================================================================

export function createMockWorkspaceArray(count = 3): Workspace[] {
  return Array.from({ length: count }, () => createMockWorkspace());
}

export function createMockTabArray(count = 5): Tab[] {
  return Array.from({ length: count }, () => createMockTab());
}

export function createMockTagArray(count = 4): Tag[] {
  return Array.from({ length: count }, () => createMockTag());
}