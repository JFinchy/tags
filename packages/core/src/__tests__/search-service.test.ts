// Tests for SearchService

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchService, TabManager, TagService, WorkspaceService } from '../services/index.js';
import type { SearchQuery, StorageProvider, Tab, Tag, Workspace } from '../types/index.js';
import {
  createMockSearchQuery,
  createMockTab,
  createMockTag,
  createMockWorkspace,
} from './factories.js';

describe('SearchService', () => {
  let searchService: SearchService;
  let mockTabManager: TabManager;
  let mockWorkspaceService: WorkspaceService;
  let mockTagService: TagService;
  let mockTabs: Tab[];
  let mockWorkspaces: Workspace[];
  let mockTags: Tag[];

  beforeEach(() => {
    const mockStorage: StorageProvider = {
      get: vi.fn(),
      set: vi.fn(),
      remove: vi.fn(),
      clear: vi.fn(),
      getAll: vi.fn(),
      onChanged: vi.fn(),
    };

    mockWorkspaceService = new WorkspaceService(mockStorage);
    mockTabManager = new TabManager(mockStorage, mockWorkspaceService);
    mockTagService = new TagService(mockStorage);
    searchService = new SearchService(mockTabManager, mockTagService, mockWorkspaceService);

    // Create mock data
    mockWorkspaces = [
      createMockWorkspace({ id: 'ws1', name: 'Work' }),
      createMockWorkspace({ id: 'ws2', name: 'Personal' }),
    ];

    mockTags = [
      createMockTag({ id: 'tag1', name: 'javascript' }),
      createMockTag({ id: 'tag2', name: 'react' }),
    ];

    mockTabs = [
      createMockTab({
        id: 'tab1',
        title: 'React Documentation',
        url: 'https://reactjs.org/docs',
        workspaceId: 'ws1',
        tags: ['tag2'],
        metadata: {
          domain: 'reactjs.org',
          visitCount: 10,
          timeSpent: 30000,
        },
        lastAccessed: new Date('2024-01-15'),
        createdAt: new Date('2024-01-15'),
      }),
      createMockTab({
        id: 'tab2',
        title: 'JavaScript Guide',
        url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript',
        workspaceId: 'ws1',
        tags: ['tag1'],
        metadata: {
          domain: 'developer.mozilla.org',
          visitCount: 5,
          timeSpent: 15000,
        },
        lastAccessed: new Date('2024-01-10'),
        createdAt: new Date('2024-01-10'),
      }),
      createMockTab({
        id: 'tab3',
        title: 'GitHub Repository',
        url: 'https://github.com/user/repo',
        workspaceId: 'ws2',
        tags: [],
        metadata: {
          domain: 'github.com',
          visitCount: 20,
          timeSpent: 45000,
        },
        lastAccessed: new Date('2024-01-20'),
        createdAt: new Date('2024-01-20'),
      }),
    ];

    // Mock the services
    vi.spyOn(mockTabManager, 'getAllTabs').mockReturnValue(mockTabs);
    vi.spyOn(mockWorkspaceService, 'getWorkspace').mockImplementation(
      (id) => mockWorkspaces.find((w) => w.id === id) || null
    );
    vi.spyOn(mockTagService, 'getTag').mockImplementation(
      (id) => mockTags.find((t) => t.id === id) || null
    );
    vi.spyOn(mockTagService, 'searchTags').mockImplementation((query) =>
      mockTags.filter((t) => t.name.toLowerCase().includes(query.toLowerCase()))
    );
  });

  describe('search', () => {
    it('should return all tabs when no filters applied', async () => {
      const query: SearchQuery = {};
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(3);
      expect(result.totalCount).toBe(3);
    });

    it('should filter by text in title', async () => {
      const query: SearchQuery = { text: 'React' };
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(1);
      expect(result.tabs[0].title).toContain('React');
    });

    it('should filter by text in URL', async () => {
      const query: SearchQuery = { text: 'github' };
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(1);
      expect(result.tabs[0].url).toContain('github');
    });

    it('should filter by text in domain', async () => {
      const query: SearchQuery = { text: 'mozilla' };
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(1);
      expect(result.tabs[0].metadata.domain).toContain('mozilla');
    });

    it('should filter by workspace IDs', async () => {
      const query: SearchQuery = { workspaceIds: ['ws1'] };
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(2);
      expect(result.tabs.every((tab) => tab.workspaceId === 'ws1')).toBe(true);
    });

    it('should filter by tag IDs', async () => {
      const query: SearchQuery = { tagIds: ['tag1'] };
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(1);
      expect(result.tabs[0].tags).toContain('tag1');
    });

    it('should filter by domains', async () => {
      const query: SearchQuery = { domains: ['reactjs.org'] };
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(1);
      expect(result.tabs[0].metadata.domain).toBe('reactjs.org');
    });

    it('should filter by date range', async () => {
      const query: SearchQuery = {
        dateRange: {
          start: new Date('2024-01-12'),
          end: new Date('2024-01-18'),
        },
      };
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(1);
      expect(result.tabs[0].id).toBe('tab1');
    });

    it('should combine multiple filters', async () => {
      const query: SearchQuery = {
        text: 'React',
        workspaceIds: ['ws1'],
        tagIds: ['tag2'],
      };
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(1);
      expect(result.tabs[0].title).toContain('React');
      expect(result.tabs[0].workspaceId).toBe('ws1');
      expect(result.tabs[0].tags).toContain('tag2');
    });

    it('should sort by relevance (default)', async () => {
      const query: SearchQuery = {};
      const result = await searchService.search(query);

      // Should be sorted by a combination of visit count and recency
      // tab3 has highest visit count and is most recent
      expect(result.tabs[0].id).toBe('tab3');
    });

    it('should sort by date', async () => {
      const query: SearchQuery = { sortBy: 'date', sortOrder: 'desc' };
      const result = await searchService.search(query);

      expect(result.tabs[0].id).toBe('tab3'); // Most recent
      expect(result.tabs[1].id).toBe('tab1');
      expect(result.tabs[2].id).toBe('tab2'); // Oldest
    });

    it('should sort by title', async () => {
      const query: SearchQuery = { sortBy: 'title', sortOrder: 'asc' };
      const result = await searchService.search(query);

      const titles = result.tabs.map((tab) => tab.title);
      expect(titles).toEqual([...titles].sort());
    });

    it('should sort by domain', async () => {
      const query: SearchQuery = { sortBy: 'domain', sortOrder: 'asc' };
      const result = await searchService.search(query);

      const domains = result.tabs.map((tab) => tab.metadata.domain);
      expect(domains).toEqual([...domains].sort());
    });
  });

  describe('generateFacets', () => {
    it('should generate workspace facets', async () => {
      const query: SearchQuery = {};
      const result = await searchService.search(query);

      expect(result.facets.workspaces).toHaveLength(2);

      const workspaceFacet = result.facets.workspaces.find((f) => f.id === 'ws1');
      expect(workspaceFacet?.count).toBe(2);
      expect(workspaceFacet?.name).toBe('Work');
    });

    it('should generate tag facets', async () => {
      const query: SearchQuery = {};
      const result = await searchService.search(query);

      expect(result.facets.tags).toHaveLength(2);

      const tagFacet = result.facets.tags.find((f) => f.id === 'tag1');
      expect(tagFacet?.count).toBe(1);
      expect(tagFacet?.name).toBe('javascript');
    });

    it('should generate domain facets', async () => {
      const query: SearchQuery = {};
      const result = await searchService.search(query);

      expect(result.facets.domains).toHaveLength(3);

      const domainFacet = result.facets.domains.find((f) => f.domain === 'github.com');
      expect(domainFacet?.count).toBe(1);
    });

    it('should update facets based on filtered results', async () => {
      const query: SearchQuery = { workspaceIds: ['ws1'] };
      const result = await searchService.search(query);

      expect(result.facets.workspaces).toHaveLength(1);
      expect(result.facets.workspaces[0].id).toBe('ws1');
      expect(result.facets.workspaces[0].count).toBe(2);
    });
  });

  describe('generateSuggestions', () => {
    it('should return empty array for empty query', async () => {
      const query: SearchQuery = {};
      const result = await searchService.search(query);

      expect(result.suggestions).toHaveLength(0);
    });

    it('should include matching tag suggestions', async () => {
      const query: SearchQuery = { text: 'java' };
      const result = await searchService.search(query);

      expect(result.suggestions).toContain('javascript');
    });

    it('should include matching domain suggestions', async () => {
      const query: SearchQuery = { text: 'git' };
      const result = await searchService.search(query);

      expect(result.suggestions).toContain('github.com');
    });

    it('should limit suggestions', async () => {
      const query: SearchQuery = { text: 'e' }; // Very broad query
      const result = await searchService.search(query);

      expect(result.suggestions.length).toBeLessThanOrEqual(5);
    });

    it('should prioritize popular domains', async () => {
      // Add more tabs from github to make it more popular
      const additionalGithubTabs = [
        createMockTab({
          url: 'https://github.com/another/repo',
          metadata: { domain: 'github.com', visitCount: 1, timeSpent: 1000 },
        }),
        createMockTab({
          url: 'https://github.com/third/repo',
          metadata: { domain: 'github.com', visitCount: 1, timeSpent: 1000 },
        }),
      ];

      vi.spyOn(mockTabManager, 'getAllTabs').mockReturnValue([
        ...mockTabs,
        ...additionalGithubTabs,
      ]);

      const query: SearchQuery = { text: 'git' };
      const result = await searchService.search(query);

      expect(result.suggestions).toContain('github.com');
    });
  });

  describe('case insensitive search', () => {
    it('should be case insensitive for text search', async () => {
      const query1: SearchQuery = { text: 'REACT' };
      const query2: SearchQuery = { text: 'react' };
      const query3: SearchQuery = { text: 'React' };

      const result1 = await searchService.search(query1);
      const result2 = await searchService.search(query2);
      const result3 = await searchService.search(query3);

      expect(result1.tabs).toHaveLength(1);
      expect(result2.tabs).toHaveLength(1);
      expect(result3.tabs).toHaveLength(1);
      expect(result1.tabs[0].id).toBe(result2.tabs[0].id);
      expect(result2.tabs[0].id).toBe(result3.tabs[0].id);
    });
  });

  describe('empty results', () => {
    it('should handle queries with no results', async () => {
      const query: SearchQuery = { text: 'nonexistent' };
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(0);
      expect(result.totalCount).toBe(0);
      expect(result.facets.workspaces).toHaveLength(0);
      expect(result.facets.tags).toHaveLength(0);
      expect(result.facets.domains).toHaveLength(0);
    });

    it('should handle empty tab list', async () => {
      vi.spyOn(mockTabManager, 'getAllTabs').mockReturnValue([]);

      const query: SearchQuery = {};
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(0);
      expect(result.totalCount).toBe(0);
    });
  });

  describe('complex scenarios', () => {
    it('should handle multiple workspace and tag filters', async () => {
      const query: SearchQuery = {
        workspaceIds: ['ws1', 'ws2'],
        tagIds: ['tag1', 'tag2'],
      };
      const result = await searchService.search(query);

      // Should include tabs that match ANY workspace AND have ANY of the tags
      expect(result.tabs).toHaveLength(2);
      expect(result.tabs.some((tab) => tab.tags.includes('tag1'))).toBe(true);
      expect(result.tabs.some((tab) => tab.tags.includes('tag2'))).toBe(true);
    });

    it('should handle date range edge cases', async () => {
      const query: SearchQuery = {
        dateRange: {
          start: new Date('2024-01-15'),
          end: new Date('2024-01-15'),
        },
      };
      const result = await searchService.search(query);

      expect(result.tabs).toHaveLength(1);
      expect(result.tabs[0].id).toBe('tab1');
    });
  });
});
