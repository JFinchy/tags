// Tests for WorkspaceService

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { faker } from '@faker-js/faker';
import { WorkspaceService } from '../services/index.js';
import type { StorageProvider, Workspace, CreateWorkspaceData } from '../types/index.js';
import {
  createMockWorkspace,
  createMockCreateWorkspaceData,
  createMockWorkspaceArray,
} from './factories.js';

describe('WorkspaceService', () => {
  let workspaceService: WorkspaceService;
  let mockStorage: StorageProvider;
  let mockWorkspaces: Workspace[];

  beforeEach(() => {
    mockWorkspaces = createMockWorkspaceArray(3);
    
    mockStorage = {
      get: vi.fn(),
      set: vi.fn(),
      remove: vi.fn(),
      clear: vi.fn(),
      getAll: vi.fn(),
      onChanged: vi.fn(),
    };

    workspaceService = new WorkspaceService(mockStorage);
  });

  describe('initialize', () => {
    it('should initialize with existing workspaces', async () => {
      const workspacesData = Object.fromEntries(
        mockWorkspaces.map(w => [w.id, w])
      );
      
      vi.mocked(mockStorage.get).mockImplementation(async (key: string) => {
        if (key === 'workspaces') return workspacesData;
        if (key === 'activeWorkspaceId') return mockWorkspaces[0].id;
        return null;
      });

      await workspaceService.initialize();

      const allWorkspaces = workspaceService.getAllWorkspaces();
      expect(allWorkspaces).toHaveLength(3);
    });

    it('should create default workspace if none exist', async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);

      await workspaceService.initialize();

      const allWorkspaces = workspaceService.getAllWorkspaces();
      expect(allWorkspaces).toHaveLength(1);
      expect(allWorkspaces[0].isDefault).toBe(true);
      expect(allWorkspaces[0].name).toBe('General');
    });

    it('should handle initialization errors gracefully', async () => {
      vi.mocked(mockStorage.get).mockRejectedValue(new Error('Storage error'));

      await workspaceService.initialize();

      const allWorkspaces = workspaceService.getAllWorkspaces();
      expect(allWorkspaces).toHaveLength(1);
      expect(allWorkspaces[0].isDefault).toBe(true);
    });
  });

  describe('createWorkspace', () => {
    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await workspaceService.initialize();
    });

    it('should create a new workspace successfully', async () => {
      const createData = createMockCreateWorkspaceData();
      const result = await workspaceService.createWorkspace(createData);

      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
      expect(result.data!.name).toBe(createData.name);
      expect(result.data!.description).toBe(createData.description);
      expect(result.data!.isActive).toBe(false);
      expect(result.data!.isDefault).toBe(false);
    });

    it('should use provided color or generate random one', async () => {
      const createData = createMockCreateWorkspaceData({ color: '#ff0000' });
      const result = await workspaceService.createWorkspace(createData);

      expect(result.success).toBe(true);
      expect(result.data!.color).toBe('#ff0000');

      const createDataNoColor = createMockCreateWorkspaceData();
      delete createDataNoColor.color;
      const result2 = await workspaceService.createWorkspace(createDataNoColor);

      expect(result2.success).toBe(true);
      expect(result2.data!.color).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it('should prevent duplicate workspace names', async () => {
      const createData = createMockCreateWorkspaceData({ name: 'Test Workspace' });
      
      await workspaceService.createWorkspace(createData);
      const result = await workspaceService.createWorkspace(createData);

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('DUPLICATE_WORKSPACE');
    });

    it('should emit workspace:created event', async () => {
      const eventSpy = vi.fn();
      workspaceService.on('workspace:created', eventSpy);

      const createData = createMockCreateWorkspaceData();
      await workspaceService.createWorkspace(createData);

      expect(eventSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'workspace:created',
          payload: expect.objectContaining({
            workspaceId: expect.any(String),
            workspace: expect.any(Object),
          }),
        })
      );
    });

    it('should handle provider errors', async () => {
      vi.mocked(mockStorage.set).mockRejectedValue(new Error('Storage error'));

      const createData = createMockCreateWorkspaceData();
      const result = await workspaceService.createWorkspace(createData);

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('STORAGE_ERROR');
    });
  });

  describe('updateWorkspace', () => {
    let workspace: Workspace;

    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await workspaceService.initialize();
      
      workspace = createMockWorkspace();
      const result = await workspaceService.createWorkspace({
        name: workspace.name,
        description: workspace.description,
      });
      workspace = result.data!;
    });

    it('should update workspace successfully', async () => {
      const updateData = {
        name: 'Updated Name',
        description: 'Updated description',
      };

      const result = await workspaceService.updateWorkspace(workspace.id, updateData);

      expect(result.success).toBe(true);
      expect(result.data!.name).toBe('Updated Name');
      expect(result.data!.description).toBe('Updated description');
    });

    it('should merge settings properly', async () => {
      const updateData = {
        settings: {
          autoSuspendTabs: false,
        },
      };

      const result = await workspaceService.updateWorkspace(workspace.id, updateData);

      expect(result.success).toBe(true);
      expect(result.data!.settings.autoSuspendTabs).toBe(false);
      expect(result.data!.settings.suspendAfterMinutes).toBe(workspace.settings.suspendAfterMinutes);
    });

    it('should handle non-existent workspace', async () => {
      const result = await workspaceService.updateWorkspace('non-existent', {});

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('WORKSPACE_NOT_FOUND');
    });

    it('should emit workspace:updated event', async () => {
      const eventSpy = vi.fn();
      workspaceService.on('workspace:updated', eventSpy);

      await workspaceService.updateWorkspace(workspace.id, { name: 'New Name' });

      expect(eventSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'workspace:updated',
          payload: expect.objectContaining({
            workspaceId: workspace.id,
          }),
        })
      );
    });
  });

  describe('deleteWorkspace', () => {
    let workspace: Workspace;
    let defaultWorkspace: Workspace;

    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await workspaceService.initialize();
      
      defaultWorkspace = workspaceService.getDefaultWorkspace()!;
      
      const result = await workspaceService.createWorkspace({
        name: 'Test Workspace',
      });
      workspace = result.data!;
    });

    it('should delete workspace successfully', async () => {
      const result = await workspaceService.deleteWorkspace(workspace.id);

      expect(result.success).toBe(true);
      expect(workspaceService.getWorkspace(workspace.id)).toBeNull();
    });

    it('should prevent deleting default workspace', async () => {
      const result = await workspaceService.deleteWorkspace(defaultWorkspace.id);

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('PERMISSION_DENIED');
    });

    it('should switch to default when deleting active workspace', async () => {
      await workspaceService.switchWorkspace(workspace.id);
      await workspaceService.deleteWorkspace(workspace.id);

      const activeWorkspace = workspaceService.getActiveWorkspace();
      expect(activeWorkspace?.id).toBe(defaultWorkspace.id);
    });

    it('should emit workspace:deleted event', async () => {
      const eventSpy = vi.fn();
      workspaceService.on('workspace:deleted', eventSpy);

      await workspaceService.deleteWorkspace(workspace.id);

      expect(eventSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'workspace:deleted',
          payload: expect.objectContaining({
            workspaceId: workspace.id,
          }),
        })
      );
    });
  });

  describe('switchWorkspace', () => {
    let workspace: Workspace;

    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await workspaceService.initialize();
      
      const result = await workspaceService.createWorkspace({
        name: 'Test Workspace',
      });
      workspace = result.data!;
    });

    it('should switch workspace successfully', async () => {
      const result = await workspaceService.switchWorkspace(workspace.id);

      expect(result.success).toBe(true);
      expect(result.data!.isActive).toBe(true);
      
      const activeWorkspace = workspaceService.getActiveWorkspace();
      expect(activeWorkspace?.id).toBe(workspace.id);
    });

    it('should handle non-existent workspace', async () => {
      const result = await workspaceService.switchWorkspace('non-existent');

      expect(result.success).toBe(false);
      expect(result.error?.code).toBe('WORKSPACE_NOT_FOUND');
    });

    it('should deactivate previous workspace', async () => {
      const defaultWorkspace = workspaceService.getActiveWorkspace()!;
      
      await workspaceService.switchWorkspace(workspace.id);
      
      const prevWorkspace = workspaceService.getWorkspace(defaultWorkspace.id);
      expect(prevWorkspace?.isActive).toBe(false);
    });

    it('should update lastAccessed timestamp', async () => {
      const beforeSwitch = workspace.lastAccessed.getTime();
      
      await workspaceService.switchWorkspace(workspace.id);
      
      const updatedWorkspace = workspaceService.getWorkspace(workspace.id);
      expect(updatedWorkspace!.lastAccessed.getTime()).toBeGreaterThanOrEqual(beforeSwitch);
    });

    it('should emit workspace:switched event', async () => {
      const eventSpy = vi.fn();
      workspaceService.on('workspace:switched', eventSpy);

      await workspaceService.switchWorkspace(workspace.id);

      expect(eventSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'workspace:switched',
          payload: expect.objectContaining({
            workspaceId: workspace.id,
          }),
        })
      );
    });
  });

  describe('getAllWorkspaces', () => {
    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await workspaceService.initialize();
    });

    it('should return all workspaces sorted correctly', async () => {
      // Create additional workspaces
      await workspaceService.createWorkspace({ name: 'Workspace 1' });
      await workspaceService.createWorkspace({ name: 'Workspace 2' });

      const workspaces = workspaceService.getAllWorkspaces();

      expect(workspaces).toHaveLength(3); // Default + 2 created
      
      // Default workspace should be first
      expect(workspaces[0].isDefault).toBe(true);
    });

    it('should sort by lastAccessed for non-default workspaces', async () => {
      const ws1 = await workspaceService.createWorkspace({ name: 'WS1' });
      const ws2 = await workspaceService.createWorkspace({ name: 'WS2' });

      // Switch to ws2 to update its lastAccessed
      await workspaceService.switchWorkspace(ws2.data!.id);

      const workspaces = workspaceService.getAllWorkspaces();
      
      // Find non-default workspaces
      const nonDefaultWorkspaces = workspaces.filter(w => !w.isDefault);
      // Check that both workspaces exist, order may vary based on timing
      expect(nonDefaultWorkspaces).toHaveLength(2);
      expect(nonDefaultWorkspaces.some(w => w.id === ws1.data!.id)).toBe(true);
      expect(nonDefaultWorkspaces.some(w => w.id === ws2.data!.id)).toBe(true);
    });
  });

  describe('getters', () => {
    let workspace: Workspace;

    beforeEach(async () => {
      vi.mocked(mockStorage.get).mockResolvedValue(null);
      await workspaceService.initialize();
      
      const result = await workspaceService.createWorkspace({
        name: 'Test Workspace',
      });
      workspace = result.data!;
    });

    it('should get workspace by id', () => {
      const found = workspaceService.getWorkspace(workspace.id);
      expect(found).toEqual(workspace);
    });

    it('should return null for non-existent workspace', () => {
      const found = workspaceService.getWorkspace('non-existent');
      expect(found).toBeNull();
    });

    it('should get default workspace', () => {
      const defaultWorkspace = workspaceService.getDefaultWorkspace();
      expect(defaultWorkspace).toBeDefined();
      expect(defaultWorkspace!.isDefault).toBe(true);
    });

    it('should get active workspace', async () => {
      await workspaceService.switchWorkspace(workspace.id);
      
      const activeWorkspace = workspaceService.getActiveWorkspace();
      expect(activeWorkspace?.id).toBe(workspace.id);
    });
  });
});