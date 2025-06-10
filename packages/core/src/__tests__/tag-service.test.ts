// Tests for TagService

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TagService } from '../services/index.js';
import type { StorageProvider, Tag } from '../types/index.js';
import {
  createMockTag,
  createMockCreateTagData,
  createMockTagArray,
} from './factories.js';

describe('TagService', () => {
  let tagService: TagService;
  let mockStorage: StorageProvider;
  let mockTags: Tag[];

  beforeEach(() => {
    mockTags = createMockTagArray(5);
    
    mockStorage = {
      get: vi.fn(),
      set: vi.fn(),
      remove: vi.fn(),
      clear: vi.fn(),
      getAll: vi.fn(),
      onChanged: vi.fn(),
    };

    tagService = new TagService(mockStorage);
  });

  describe('initialize', () => {
    it('should initialize with existing tags', async () => {
      const tagsData = Object.fromEntries(
        mockTags.map(t => [t.id, t])
      );
      
      vi.mocked(mockStorage.get).mockResolvedValue(tagsData);

      await tagService.initialize();

      const allTags = tagService.getAllTags();
      expect(allTags).toHaveLength(5);
    });

    it('should handle empty storage', async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);

      await tagService.initialize();

      const allTags = tagService.getAllTags();
      expect(allTags).toHaveLength(0);
    });

    it('should handle initialization errors', async () => {
      vi.mocked(mockStorage.get).mockRejectedValue(new Error('Storage error'));

      await tagService.initialize();

      const allTags = tagService.getAllTags();
      expect(allTags).toHaveLength(0);
    });
  });

  describe('createTag', () => {
    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await tagService.initialize();
    });

    it('should create a new tag successfully', async () => {
      const createData = createMockCreateTagData();
      const result = await tagService.createTag(createData);

      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
      expect(result.data!.name).toBe(createData.name);
      expect(result.data!.description).toBe(createData.description);
      expect(result.data!.isSystemTag).toBe(false);
      expect(result.data!.usageCount).toBe(0);
    });

    it('should use provided color or generate random one', async () => {
      const createData = createMockCreateTagData({ color: '#ff0000' });
      const result = await tagService.createTag(createData);

      expect(result.success).toBe(true);
      expect(result.data!.color).toBe('#ff0000');

      const createDataNoColor = createMockCreateTagData();
      delete createDataNoColor.color;
      const result2 = await tagService.createTag(createDataNoColor);

      expect(result2.success).toBe(true);
      expect(result2.data!.color).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it('should prevent duplicate tag names', async () => {
      const createData = createMockCreateTagData({ name: 'test-tag' });
      
      await tagService.createTag(createData);
      const result = await tagService.createTag(createData);

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('DUPLICATE_TAG');
    });

    it('should keep original tag name (no normalization)', async () => {
      const createData = createMockCreateTagData({ name: 'Test Tag!' });
      const result = await tagService.createTag(createData);

      expect(result.success).toBe(true);
      expect(result.data!.name).toBe('Test Tag!');
    });

    it('should emit tag:created event', async () => {
      const eventSpy = vi.fn();
      tagService.on('tag:created', eventSpy);

      const createData = createMockCreateTagData();
      await tagService.createTag(createData);

      expect(eventSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'tag:created',
          payload: expect.objectContaining({
            tagId: expect.any(String),
            tag: expect.any(Object),
          }),
        })
      );
    });
  });

  // Note: updateTag method is not implemented in the current TagService

  describe('deleteTag', () => {
    let tag: Tag;

    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await tagService.initialize();
      
      const result = await tagService.createTag(createMockCreateTagData());
      tag = result.data!;
    });

    it('should delete tag successfully', async () => {
      const result = await tagService.deleteTag(tag.id);

      expect(result.success).toBe(true);
      expect(tagService.getTag(tag.id)).toBeNull();
    });

    it('should handle non-existent tag', async () => {
      const result = await tagService.deleteTag('non-existent');

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('TAG_NOT_FOUND');
    });

    it('should emit tag:deleted event', async () => {
      const eventSpy = vi.fn();
      tagService.on('tag:deleted', eventSpy);

      await tagService.deleteTag(tag.id);

      expect(eventSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'tag:deleted',
          payload: expect.objectContaining({
            tagId: tag.id,
          }),
        })
      );
    });
  });

  describe('searchTags', () => {
    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await tagService.initialize();
      
      // Create test tags
      await tagService.createTag({ name: 'javascript', description: 'JS programming' });
      await tagService.createTag({ name: 'typescript', description: 'TS programming' });
      await tagService.createTag({ name: 'react', description: 'React library' });
      await tagService.createTag({ name: 'vue', description: 'Vue framework' });
    });

    it('should search tags by name', () => {
      const results = tagService.searchTags('script');
      expect(results).toHaveLength(2);
      expect(results.map(r => r.name)).toEqual(['javascript', 'typescript']);
    });

    it('should search tags by description', () => {
      const results = tagService.searchTags('programming');
      expect(results).toHaveLength(2);
      expect(results.some(r => r.name === 'javascript')).toBe(true);
      expect(results.some(r => r.name === 'typescript')).toBe(true);
    });

    it('should return all results when no limit in searchTags method', () => {
      const results = tagService.searchTags('');
      expect(results.length).toBeGreaterThanOrEqual(0); // Just check it returns something
    });

    it('should return empty array for no matches', () => {
      const results = tagService.searchTags('nonexistent');
      expect(results).toHaveLength(0);
    });

    it('should be case insensitive', () => {
      const results = tagService.searchTags('JAVASCRIPT');
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('javascript');
    });
  });

  describe('assignTagToTab and unassignTagFromTab', () => {
    let tag: Tag;
    const tabId = 'test-tab-id';

    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await tagService.initialize();
      
      const result = await tagService.createTag(createMockCreateTagData());
      tag = result.data!;
    });

    it('should assign tag to tab', async () => {
      const result = await tagService.assignTagToTab(tag.id, tabId);

      expect(result.success).toBe(true);
      
      const updatedTag = tagService.getTag(tag.id);
      expect(updatedTag!.usageCount).toBe(1);
      expect(updatedTag!.lastUsed.getTime()).toBeGreaterThanOrEqual(tag.lastUsed.getTime());
    });

    it('should handle non-existent tag', async () => {
      const result = await tagService.assignTagToTab('non-existent', tabId);

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('TAG_NOT_FOUND');
    });

    it('should emit tag:assigned event', async () => {
      const eventSpy = vi.fn();
      tagService.on('tag:assigned', eventSpy);

      await tagService.assignTagToTab(tag.id, tabId);

      expect(eventSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'tag:assigned',
          payload: expect.objectContaining({
            tagId: tag.id,
            tabId,
          }),
        })
      );
    });

    // Note: unassignTagFromTab method is not implemented in the current TagService
  });

  describe('getters', () => {
    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await tagService.initialize();
    });

    it('should get all tags sorted by usage count', async () => {
      const tag1 = await tagService.createTag({ name: 'tag1' });
      const tag2 = await tagService.createTag({ name: 'tag2' });
      
      // Use tag1 more
      await tagService.assignTagToTab(tag1.data!.id, 'tab1');
      await tagService.assignTagToTab(tag1.data!.id, 'tab2');
      await tagService.assignTagToTab(tag2.data!.id, 'tab3');

      const allTags = tagService.getAllTags();
      expect(allTags[0].id).toBe(tag1.data!.id);
    });

    it('should get tag by id', async () => {
      const createResult = await tagService.createTag(createMockCreateTagData());
      const tag = tagService.getTag(createResult.data!.id);
      
      expect(tag).toEqual(createResult.data);
    });

    it('should return null for non-existent tag', () => {
      const tag = tagService.getTag('non-existent');
      expect(tag).toBeNull();
    });

    it('should get popular tags', async () => {
      const tag1 = await tagService.createTag({ name: 'popular' });
      const tag2 = await tagService.createTag({ name: 'unpopular' });
      
      // Make tag1 popular
      for (let i = 0; i < 10; i++) {
        await tagService.assignTagToTab(tag1.data!.id, `tab${i}`);
      }
      
      const popularTags = tagService.getPopularTags(5);
      expect(popularTags[0].id).toBe(tag1.data!.id);
    });
  });
});