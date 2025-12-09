import React, { useState, useEffect, useCallback, useRef } from 'react';
import { 
  MagnifyingGlassIcon,
  FunnelIcon,
  Squares2X2Icon,
  ListBulletIcon,
  TagIcon,
  ClockIcon,
  CpuChipIcon,
  GlobeAltIcon,
  PauseIcon,
  PlayIcon,
  TrashIcon,
  EyeIcon,
  ArrowPathIcon,
  PlusIcon,
  Bars3Icon,
  HandRaisedIcon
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
  verticalListSortingStrategy
} from '@dnd-kit/sortable';
import { ExtensionService, type ExtensionTab } from '../../../services/extension-service';
import { SortableTab } from '../../SortableTab';
import { TagAssignmentPopover } from '../../TagAssignmentPopover';

interface SearchTerm {
  term: string;
  type: 'include' | 'exclude';
}

interface Tag {
  id: string;
  name: string;
  color: string;
}

interface ExtensionTabSearchContentProps {
  onTabAction?: (action: string, tabId: number) => void;
  onBulkAction?: (action: string, tabIds: number[]) => void;
}

export function ExtensionTabSearchContent({ 
  onTabAction,
  onBulkAction
}: ExtensionTabSearchContentProps) {
  const [tabs, setTabs] = useState<ExtensionTab[]>([]);
  const [availableTags, setAvailableTags] = useState<Tag[]>([]);
  const [searchTerms, setSearchTerms] = useState<SearchTerm[]>([]);
  const [currentInput, setCurrentInput] = useState('');
  const [selectedTabs, setSelectedTabs] = useState<Set<number>>(new Set());
  const [viewMode, setViewMode] = useState<'detailed' | 'compact' | 'grid'>('detailed');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'memory' | 'workspace' | 'order'>('order');
  const [isDragMode, setIsDragMode] = useState(false);
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'suspended' | 'pinned'>('all');
  const [isLoading, setIsLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Load tags
  const loadTags = useCallback(async () => {
    try {
      const tags = await ExtensionService.getTags();
      setAvailableTags(tags);
    } catch (error) {
      console.error('Error loading tags:', error);
    }
  }, []);

  // Load tabs from ExtensionService
  const loadTabs = useCallback(async () => {
    try {
      setIsLoading(true);
      const serviceTabs = await ExtensionService.getAllTabs();
      setTabs(serviceTabs);
    } catch (error) {
      console.error('Error loading tabs:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTabs();
    loadTags();
    // Focus search input when mounted
    setTimeout(() => inputRef.current?.focus(), 100);
  }, [loadTabs, loadTags]);

  // Handle search input
  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentInput.trim()) return;

    const isExclude = currentInput.startsWith('-');
    const term = isExclude ? currentInput.slice(1) : currentInput;
    
    if (term.trim()) {
      setSearchTerms(prev => [...prev, {
        term: term.trim(),
        type: isExclude ? 'exclude' : 'include'
      }]);
      setCurrentInput('');
    }
  };

  // Remove search term
  const removeSearchTerm = (index: number) => {
    setSearchTerms(prev => prev.filter((_, i) => i !== index));
  };

  // Toggle search term type
  const toggleSearchTermType = (index: number) => {
    setSearchTerms(prev => prev.map((term, i) => 
      i === index 
        ? { ...term, type: term.type === 'include' ? 'exclude' : 'include' }
        : term
    ));
  };

  // Filter and sort tabs
  const filteredAndSortedTabs = tabs
    .filter(tab => {
      // Status filter
      if (filterStatus !== 'all' && tab.status !== filterStatus) {
        return false;
      }

      // Search terms filter
      if (searchTerms.length === 0) return true;

      const searchableText = `${tab.title} ${tab.url} ${tab.tags.join(' ')}`.toLowerCase();
      
      // Must match all include terms
      const includeTerms = searchTerms.filter(t => t.type === 'include');
      const excludeTerms = searchTerms.filter(t => t.type === 'exclude');

      const matchesIncludes = includeTerms.length === 0 || 
        includeTerms.every(term => searchableText.includes(term.term.toLowerCase()));

      const matchesExcludes = excludeTerms.length === 0 || 
        !excludeTerms.some(term => searchableText.includes(term.term.toLowerCase()));

      return matchesIncludes && matchesExcludes;
    })
    .sort((a, b) => {
      // Prioritize Drag Mode (Order)
      if (isDragMode) {
        // Sort by windowId first, then index
        if (a.windowId !== b.windowId) return a.windowId - b.windowId;
        return a.index - b.index;
      }

      switch (sortBy) {
        case 'name':
          return a.title.localeCompare(b.title);
        case 'memory':
          return 0; // TODO: Implement memory sorting if data available
        case 'workspace':
          return 0; // Workspace sorting simplified
        case 'order':
          // Sort by windowId first, then index
          if (a.windowId !== b.windowId) return a.windowId - b.windowId;
          return a.index - b.index;
        case 'recent':
        default:
          return new Date(b.lastAccessed).getTime() - new Date(a.lastAccessed).getTime();
      }
    });

  // Determine if drag and drop should be enabled
  const isDragEnabled = isDragMode && searchTerms.length === 0 && filterStatus === 'all';

  // Handle drag end
  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    // Find actual objects to check window constraint
    const activeTab = tabs.find(t => t.id === active.id);
    const overTab = tabs.find(t => t.id === over.id);

    if (!activeTab || !overTab) return;

    // Only allow reordering within the same window for now
    if (activeTab.windowId !== overTab.windowId) {
      console.warn("Cross-window drag not supported in this view yet.");
      return;
    }

    // Optimistic update
    const oldIndex = tabs.findIndex((t) => t.id === active.id);
    const newIndex = tabs.findIndex((t) => t.id === over.id);
    
    if (oldIndex !== -1 && newIndex !== -1) {
      setTabs((currentTabs) => {
        const reorderedTabs = arrayMove(currentTabs, oldIndex, newIndex);
        
        // We need to update the 'index' property of the tabs in the affected window
        // to ensure the sort function (active in DragMode) respects the new order.
        const affectedWindowId = activeTab.windowId;
        
        // Get all tabs for this window in their new order
        const windowTabs = reorderedTabs.filter(t => t.windowId === affectedWindowId);
        
        // Update indices locally
        return reorderedTabs.map(t => {
          if (t.windowId === affectedWindowId) {
            // Find the new index of this tab within the window's tabs
            const newWindowIndex = windowTabs.findIndex(wt => wt.id === t.id);
            return { ...t, index: newWindowIndex };
          }
          return t;
        });
      });

      // Persist to browser
      await ExtensionService.reorderTabs(activeTab.id, overTab.index);
      // Reload tabs to confirm sync
      // setTimeout(loadTabs, 500); 
    }
  };

  // Handle tab actions
  const handleTabAction = async (action: string, tabId: number) => {
    try {
      switch (action) {
        case 'activate':
          await ExtensionService.activateTab(tabId);
          break;
        case 'reload':
          await ExtensionService.reloadTab(tabId);
          break;
        case 'close':
          await ExtensionService.closeTabs([tabId]);
          break;
        case 'suspend':
          await ExtensionService.suspendTab(tabId);
          break;
        case 'pin':
          const tab = tabs.find(t => t.id === tabId);
          if (tab) {
            await ExtensionService.pinTab(tabId, !tab.pinned);
          }
          break;
      }
      onTabAction?.(action, tabId);
      await loadTabs();
    } catch (error) {
      console.error(`Error performing ${action} on tab ${tabId}:`, error);
    }
  };

  // Handle bulk add tag
  const handleBulkTagAdd = async (tagName: string) => {
    const tabIds = Array.from(selectedTabs);
    for (const tabId of tabIds) {
      await ExtensionService.addTagToTab(tabId, tagName);
    }
    onBulkAction?.('tag', tabIds);
    setSelectedTabs(new Set());
    await loadTabs();
  };

  // Handle bulk actions
  const handleBulkAction = async (action: string) => {
    const tabIds = Array.from(selectedTabs);
    try {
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
      onBulkAction?.(action, tabIds);
      setSelectedTabs(new Set());
      await loadTabs();
    } catch (error) {
      console.error(`Error performing bulk ${action}:`, error);
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Search Controls */}
      <div className="p-4 border-b border-base-300">
        {/* Search Input */}
        <form onSubmit={handleSearchSubmit} className="mb-3">
          <div className="relative">
            <MagnifyingGlassIcon className="w-4 h-4 absolute left-3 top-1/2 transform -translate-y-1/2 text-base-content/50" />
            <input
              ref={inputRef}
              type="text"
              placeholder="Type term (use -term to exclude)..."
              value={currentInput}
              onChange={(e) => setCurrentInput(e.target.value)}
              className="input input-bordered w-full pl-10"
            />
          </div>
        </form>

        {/* Search Terms */}
        {searchTerms.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-3">
            {searchTerms.map((term, index) => (
              <div 
                key={index}
                className={`badge gap-2 ${
                  term.type === 'include' ? 'badge-success' : 'badge-error'
                }`}
              >
                <button
                  onClick={() => toggleSearchTermType(index)}
                  className="text-xs"
                >
                  {term.type === 'include' ? '+' : '-'}
                </button>
                <span>{term.term}</span>
                <button
                  onClick={() => removeSearchTerm(index)}
                  className="text-xs"
                >
                  ×
                </button>
              </div>
            ))}
            <button
              onClick={() => setSearchTerms([])}
              className="btn btn-ghost btn-xs"
              aria-label="Clear All Search Terms"
            >
              Clear All
            </button>
          </div>
        )}

        {/* Filters and Controls */}
        <div className="flex justify-between items-center gap-4">
          <div className="flex gap-2 items-center">
            {/* Status Filter */}
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as any)}
              className="select select-bordered select-sm"
            >
              <option value="all">All Tabs</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="pinned">Pinned</option>
            </select>

            <div className="h-4 w-px bg-base-content/20 mx-1"></div>

            {/* Drag Mode Toggle */}
            <button
              onClick={() => setIsDragMode(!isDragMode)}
              className={`btn btn-sm btn-square ${isDragMode ? 'btn-primary' : 'btn-ghost'}`}
              aria-label={isDragMode ? 'Disable Manual Reordering' : 'Enable Manual Reordering'}
              title="Manual Reordering (Drag & Drop)"
            >
              <HandRaisedIcon className="w-4 h-4" />
            </button>

            {/* Sort By */}
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              disabled={isDragMode}
              className="select select-bordered select-sm w-fit"
              aria-label="Sort Tabs"
            >
              <option value="order">Tab Order</option>
              <option value="recent">Recent</option>
              <option value="name">Name</option>
              <option value="workspace">Workspace</option>
            </select>
          </div>

          {/* View Mode */}
          <div className="btn-group">
            <button
              onClick={() => setViewMode('detailed')}
              className={`btn btn-sm ${viewMode === 'detailed' ? 'btn-active' : ''}`}
            >
              <ListBulletIcon className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('compact')}
              className={`btn btn-sm ${viewMode === 'compact' ? 'btn-active' : ''}`}
            >
              <FunnelIcon className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('grid')}
              className={`btn btn-sm ${viewMode === 'grid' ? 'btn-active' : ''}`}
            >
              <Squares2X2Icon className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Bulk Actions */}
        {selectedTabs.size > 0 && (
          <div className="flex flex-wrap gap-2 items-center mt-3 p-2 bg-base-200 rounded">
            <span className="text-sm font-medium">
              {selectedTabs.size} selected
            </span>
            
            <div className="h-4 w-px bg-base-content/20 mx-1"></div>

            {/* Add Tag - Right Hand Side */}
            <TagAssignmentPopover 
              tags={availableTags} 
              onSelectTag={handleBulkTagAdd} 
              onTagCreated={loadTags} // Pass loadTags to refresh after new tag creation
            />

            <div className="h-4 w-px bg-base-content/20 mx-1"></div>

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
            <button
              onClick={() => setSelectedTabs(new Set())}
              className="btn btn-ghost btn-xs"
              aria-label="Clear Selected Tabs"
            >
              Clear Selection
            </button>
          </div>
        )}
      </div>

      {/* Results */}
      <div className="flex-1 overflow-y-auto p-4">
        {isLoading ? (
          <div className="flex items-center justify-center h-32">
            <span role="status" className="loading loading-spinner loading-md"></span>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={filteredAndSortedTabs.map(t => t.id)}
              strategy={verticalListSortingStrategy}
              disabled={!isDragEnabled}
            >
              <div className={
                viewMode === 'grid' ? 'grid grid-cols-2 gap-3' :
                viewMode === 'compact' ? 'space-y-1' : 'space-y-3'
              }>
                {filteredAndSortedTabs.map((tab) => (
                  <SortableTab
                    key={tab.id}
                    tab={tab}
                    isSelected={selectedTabs.has(tab.id)}
                    onSelect={(checked) => {
                      const newSelected = new Set(selectedTabs);
                      if (checked) newSelected.add(tab.id);
                      else newSelected.delete(tab.id);
                      setSelectedTabs(newSelected);
                    }}
                    onAction={handleTabAction}
                    viewMode={viewMode}
                    isDragEnabled={isDragEnabled}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
        
        {!isLoading && filteredAndSortedTabs.length === 0 && (
          <div className="text-center py-8 text-base-content/60">
            {searchTerms.length > 0 ? 
              'No tabs match your search criteria.' : 
              'No tabs found.'
            }
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="p-4 border-t border-base-300">
        <div className="flex justify-between items-center text-sm text-base-content/70">
          <span>
            {filteredAndSortedTabs.length} of {tabs.length} tabs
            {searchTerms.length > 0 && ' (filtered)'}
          </span>
          <button onClick={loadTabs} className="btn btn-ghost btn-xs">
            Refresh
          </button>
        </div>
      </div>
    </div>
  );
}