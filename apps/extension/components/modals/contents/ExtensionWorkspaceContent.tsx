import React, { useState, useEffect, useCallback } from 'react';
import { 
  MagnifyingGlassIcon,
  Squares2X2Icon,
  FunnelIcon,
  TrashIcon,
  PauseIcon,
  TagIcon,
  PinIcon,
  PlayIcon,
  ArrowPathIcon,
  XMarkIcon,
  FolderPlusIcon
} from '@heroicons/react/24/outline';
import { 
  DndContext, 
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  rectSortingStrategy
} from '@dnd-kit/sortable';
import browser from 'webextension-polyfill';
import { ExtensionService, type ExtensionTab } from '../../../services/extension-service';
import { SortableTab } from '../../SortableTab';

// Removed local ExtensionTab interface, now importing from services/extension-service

interface ExtensionWorkspaceContentProps {
  onWorkspaceAction?: (action: string, workspaceId: string) => void;
}

const CHROME_COLOR_MAP: Record<string, string> = {
  grey: '#5f6368',
  blue: '#1a73e8',
  red: '#d93025',
  yellow: '#e37400',
  green: '#188038',
  pink: '#d01884',
  purple: '#9334e6',
  cyan: '#007b83',
  orange: '#fa903e',
};

export function ExtensionWorkspaceContent({ 
  onWorkspaceAction 
}: ExtensionWorkspaceContentProps) {
  const [tabs, setTabs] = useState<ExtensionTab[]>([]);
  const [tabGroups, setTabGroups] = useState<any[]>([]);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [selectedTabs, setSelectedTabs] = useState<Set<number>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [isLoading, setIsLoading] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Load tabs from Chrome API
  const loadTabs = useCallback(async () => {
    try {
      setIsLoading(true);
      const serviceTabs = await ExtensionService.getAllTabs();
      // Directly use serviceTabs as they conform to the imported ExtensionTab interface
      setTabs(serviceTabs);
    } catch (error) {
      console.error('Error loading tabs:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Load tab groups
  const loadTabGroups = useCallback(async () => {
    try {
      const groups = await ExtensionService.getTabGroups();
      setTabGroups(groups);
    } catch (error) {
      console.error('Error loading tab groups:', error);
    }
  }, []);

  // Load workspaces from storage
  const loadWorkspaces = useCallback(async () => {
    try {
      const result = await browser.storage.local.get(['workspaces']);
      setWorkspaces(result.workspaces || []);
    } catch (error) {
      console.error('Error loading workspaces:', error);
    }
  }, []);

  useEffect(() => {
    loadTabs();
    loadTabGroups();
    loadWorkspaces();
  }, [loadTabs, loadTabGroups, loadWorkspaces]);

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;

    if (active.id !== over?.id) {
      setTabs((items) => {
        const oldIndex = items.findIndex((item) => item.id === active.id);
        const newIndex = items.findIndex((item) => item.id === over?.id);
        
        // Reorder in browser
        ExtensionService.reorderTabs(active.id as number, newIndex).catch(console.error);

        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };

  // Handle tab actions
  const handleTabAction = async (action: string, tabId: number) => {
    try {
      switch (action) {
        case 'close':
          await ExtensionService.closeTabs([tabId]);
          break;
        case 'suspend':
          await ExtensionService.suspendTab(tabId);
          break;
        case 'activate':
          await ExtensionService.activateTab(tabId);
          break;
        case 'pin':
          const tab = tabs.find(t => t.id === tabId);
          if (tab) {
            await ExtensionService.pinTab(tabId, !tab.pinned);
          }
          break;
      }
      // Reload tabs after action
      await loadTabs();
      await loadTabGroups();
    } catch (error) {
      console.error(`Error performing ${action} on tab ${tabId}:`, error);
    }
  };

  // Handle create group
  const handleCreateGroup = async () => {
    try {
      const tabIds = Array.from(selectedTabs);
      if (tabIds.length === 0) return;

      const groupName = window.prompt("Enter a name for the new group (optional):");
      
      const response = await ExtensionService.groupTabs(tabIds);
      if (response.success && response.data) {
        const groupId = response.data;
        if (groupName) {
          await ExtensionService.updateGroup(groupId, { title: groupName });
        }
      }
      
      setSelectedTabs(new Set());
      await loadTabs();
      await loadTabGroups();
    } catch (error) {
      console.error('Error creating group:', error);
    }
  };

  // Handle bulk actions
  const handleBulkAction = async (action: string) => {
    try {
      const tabIds = Array.from(selectedTabs);
      switch (action) {
        case 'close':
          await ExtensionService.closeTabs(tabIds);
          break;
        case 'suspend':
          for (const tabId of tabIds) {
            await ExtensionService.suspendTab(tabId);
          }
          break;
        case 'pin':
          for (const tabId of tabIds) {
            const tab = tabs.find(t => t.id === tabId);
            if (tab) {
              await ExtensionService.pinTab(tabId, !tab.pinned);
            }
          }
          break;
      }
      setSelectedTabs(new Set());
      await loadTabs();
      await loadTabGroups();
    } catch (error) {
      console.error(`Error performing bulk ${action}:`, error);
    }
  };

  // Filter tabs based on search
  const filteredTabs = tabs.filter(tab => {
    return tab.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
           tab.url.toLowerCase().includes(searchQuery.toLowerCase());
  });

  // Group tabs for rendering
  const groupedTabs = filteredTabs.reduce((acc, tab) => {
    const groupId = tab.groupId && tab.groupId !== -1 ? tab.groupId : 'ungrouped';
    if (!acc[groupId]) acc[groupId] = [];
    acc[groupId].push(tab);
    return acc;
  }, {} as Record<string | number, ExtensionTab[]>);

  const renderTabGroup = (groupId: string | number, groupTabs: ExtensionTab[]) => {
    if (groupId === 'ungrouped') {
      return (
        <div key="ungrouped" className={viewMode === 'grid' ? 'grid grid-cols-2 gap-2' : 'space-y-2'}>
          {groupTabs.map(tab => renderSortableTab(tab))}
        </div>
      );
    }

    const group = tabGroups.find(g => g.id === groupId);
    const color = group?.color ? (CHROME_COLOR_MAP[group.color] || CHROME_COLOR_MAP['grey']) : CHROME_COLOR_MAP['grey'];
    
    return (
      <div key={groupId} className="mb-4 rounded-lg border border-base-300 overflow-hidden">
        <div 
          className="px-3 py-2 text-sm font-medium text-white flex items-center gap-2"
          style={{ backgroundColor: color }}
        >
          <span>{group?.title || 'Untitled Group'}</span>
          <span className="text-xs opacity-75">({groupTabs.length} tabs)</span>
        </div>
        <div className={`p-2 bg-base-100 ${viewMode === 'grid' ? 'grid grid-cols-2 gap-2' : 'space-y-2'}`}>
          {groupTabs.map(tab => renderSortableTab(tab))}
        </div>
      </div>
    );
  };

  const renderSortableTab = (tab: ExtensionTab) => (
    <SortableTab
      key={tab.id}
      tab={tab}
      viewMode={viewMode}
      isSelected={selectedTabs.has(tab.id)}
      onSelect={(checked) => {
        const newSelected = new Set(selectedTabs);
        if (checked) {
          newSelected.add(tab.id);
        } else {
          newSelected.delete(tab.id);
        }
        setSelectedTabs(newSelected);
      }}
      onAction={handleTabAction}
    />
  );

  return (
    <div className="flex flex-col h-full">
      {/* Search and controls */}
      <div className="p-4 border-b border-base-300">
        <div className="flex gap-2 mb-3">
          <div className="relative flex-1">
            <MagnifyingGlassIcon className="w-4 h-4 absolute left-3 top-1/2 transform -translate-y-1/2 text-base-content/50" />
            <input
              type="text"
              placeholder="Search tabs..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="input input-bordered input-sm w-full pl-10"
            />
          </div>
          <button 
            onClick={() => setViewMode(viewMode === 'list' ? 'grid' : 'list')}
            className="btn btn-ghost btn-sm"
          >
            {viewMode === 'list' ? <Squares2X2Icon className="w-4 h-4" /> : <FunnelIcon className="w-4 h-4" />}
          </button>
        </div>

        {/* Bulk actions */}
        {selectedTabs.size > 0 && (
          <div className="flex gap-2 items-center">
            <span className="text-sm text-base-content/70">
              {selectedTabs.size} selected
            </span>
            <button 
              onClick={handleCreateGroup}
              className="btn btn-primary btn-xs"
            >
              <FolderPlusIcon className="w-3 h-3" />
              Group
            </button>
            <button 
              onClick={() => handleBulkAction('close')}
              className="btn btn-error btn-xs"
            >
              <TrashIcon className="w-3 h-3" />
              Close
            </button>
            <button 
              onClick={() => handleBulkAction('suspend')}
              className="btn btn-warning btn-xs"
            >
              <PauseIcon className="w-3 h-3" />
              Suspend
            </button>
            <button 
              onClick={() => handleBulkAction('pin')}
              className="btn btn-info btn-xs"
            >
              Pin/Unpin
            </button>
          </div>
        )}
      </div>

      {/* Tab list */}
      <div className="flex-1 overflow-y-auto p-4">
        {isLoading ? (
          <div className="flex items-center justify-center h-32">
            <span className="loading loading-spinner loading-md"></span>
          </div>
        ) : (
          <DndContext 
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext 
              items={filteredTabs.map(t => t.id)}
              strategy={viewMode === 'list' ? verticalListSortingStrategy : rectSortingStrategy}
            >
              <div className="space-y-4">
                {/* Render ungrouped tabs first */}
                {groupedTabs['ungrouped'] && renderTabGroup('ungrouped', groupedTabs['ungrouped'])}
                
                {/* Render grouped tabs */}
                {Object.keys(groupedTabs)
                  .filter(groupId => groupId !== 'ungrouped')
                  .map(groupId => renderTabGroup(Number(groupId), groupedTabs[groupId]))}
              </div>
            </SortableContext>
          </DndContext>
        )}
        
        {!isLoading && filteredTabs.length === 0 && (
          <div className="text-center py-8 text-base-content/60">
            No tabs found matching your search.
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="p-4 border-t border-base-300">
        <div className="flex justify-between items-center text-sm text-base-content/70">
          <span>{filteredTabs.length} tabs total</span>
          <button onClick={() => { loadTabs(); loadTabGroups(); }} className="btn btn-ghost btn-xs">
            Refresh
          </button>
        </div>
      </div>
    </div>
  );
}
