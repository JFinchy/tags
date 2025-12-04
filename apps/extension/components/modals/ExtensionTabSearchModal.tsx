import React, { useState, useEffect, useCallback, useRef } from 'react';
import { 
  XMarkIcon,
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
  EyeIcon
} from '@heroicons/react/24/outline';
import browser from 'webextension-polyfill';

interface SearchTerm {
  term: string;
  type: 'include' | 'exclude';
}

interface ExtensionTab {
  id: number;
  name: string;
  url: string;
  icon?: string;
  workspace: string;
  status: 'active' | 'suspended' | 'pinned';
  lastAccessed: string;
  memoryUsage?: string;
  tags: string[];
  isPinned: boolean;
  windowId: number;
}

interface ExtensionTabSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onTabAction?: (action: string, tabId: number) => void;
  onBulkAction?: (action: string, tabIds: number[]) => void;
}

export default function ExtensionTabSearchModal({ 
  isOpen, 
  onClose,
  onTabAction,
  onBulkAction 
}: ExtensionTabSearchModalProps) {
  const [tabs, setTabs] = useState<ExtensionTab[]>([]);
  const [searchTerms, setSearchTerms] = useState<SearchTerm[]>([]);
  const [currentInput, setCurrentInput] = useState('');
  const [selectedTabs, setSelectedTabs] = useState<Set<number>>(new Set());
  const [viewMode, setViewMode] = useState<'detailed' | 'compact' | 'grid'>('detailed');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'memory' | 'workspace'>('recent');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'suspended' | 'pinned'>('all');
  const [isLoading, setIsLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Load tabs from Chrome API
  const loadTabs = useCallback(async () => {
    try {
      setIsLoading(true);
      const chromeTabs = await browser.tabs.query({});
      const extensionTabs: ExtensionTab[] = chromeTabs.map((tab, index) => ({
        id: tab.id || index,
        name: tab.title || 'Untitled',
        url: tab.url || '',
        icon: tab.favIconUrl,
        workspace: 'default', // TODO: Get from workspace service
        status: tab.pinned ? 'pinned' : (tab.active ? 'active' : 'suspended'),
        lastAccessed: new Date().toISOString(),
        tags: [], // TODO: Get from tag service
        isPinned: tab.pinned || false,
        windowId: tab.windowId || 0
      }));
      setTabs(extensionTabs);
    } catch (error) {
      console.error('Error loading tabs:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      loadTabs();
      // Focus search input when modal opens
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isOpen, loadTabs]);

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

      const searchableText = `${tab.name} ${tab.url} ${tab.tags.join(' ')}`.toLowerCase();
      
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
      switch (sortBy) {
        case 'name':
          return a.name.localeCompare(b.name);
        case 'memory':
          // TODO: Implement memory sorting when data is available
          return 0;
        case 'workspace':
          return a.workspace.localeCompare(b.workspace);
        case 'recent':
        default:
          return new Date(b.lastAccessed).getTime() - new Date(a.lastAccessed).getTime();
      }
    });

  // Handle tab actions
  const handleTabAction = async (action: string, tabId: number) => {
    try {
      switch (action) {
        case 'activate':
          await browser.tabs.update(tabId, { active: true });
          break;
        case 'close':
          await browser.tabs.remove(tabId);
          break;
        case 'suspend':
          await browser.tabs.discard(tabId);
          break;
        case 'pin':
          const tab = tabs.find(t => t.id === tabId);
          if (tab) {
            await browser.tabs.update(tabId, { pinned: !tab.isPinned });
          }
          break;
      }
      onTabAction?.(action, tabId);
      await loadTabs();
    } catch (error) {
      console.error(`Error performing ${action} on tab ${tabId}:`, error);
    }
  };

  // Handle bulk actions
  const handleBulkAction = async (action: string) => {
    const tabIds = Array.from(selectedTabs);
    try {
      switch (action) {
        case 'close':
          await browser.tabs.remove(tabIds);
          break;
        case 'suspend':
          for (const tabId of tabIds) {
            await browser.tabs.discard(tabId);
          }
          break;
        case 'pin':
          for (const tabId of tabIds) {
            const tab = tabs.find(t => t.id === tabId);
            if (tab) {
              await browser.tabs.update(tabId, { pinned: !tab.isPinned });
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

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-base-100 rounded-lg shadow-xl w-[600px] max-h-[700px] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-base-300">
          <h2 className="text-xl font-semibold">🔍 Tab Search</h2>
          <button 
            onClick={onClose}
            className="btn btn-ghost btn-sm btn-circle"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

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
              >
                Clear All
              </button>
            </div>
          )}

          {/* Filters and Controls */}
          <div className="flex justify-between items-center gap-4">
            <div className="flex gap-2">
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

              {/* Sort By */}
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="select select-bordered select-sm"
              >
                <option value="recent">Recent</option>
                <option value="name">Name</option>
                <option value="workspace">Workspace</option>
                <option value="memory">Memory</option>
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
            <div className="flex gap-2 items-center mt-3 p-2 bg-base-200 rounded">
              <span className="text-sm font-medium">
                {selectedTabs.size} selected
              </span>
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

        {/* Results */}
        <div className="flex-1 overflow-y-auto p-4">
          {isLoading ? (
            <div className="flex items-center justify-center h-32">
              <span className="loading loading-spinner loading-md"></span>
            </div>
          ) : (
            <div className={
              viewMode === 'grid' ? 'grid grid-cols-2 gap-3' :
              viewMode === 'compact' ? 'space-y-1' : 'space-y-3'
            }>
              {filteredAndSortedTabs.map((tab) => (
                <div 
                  key={tab.id}
                  className={`${
                    viewMode === 'compact' 
                      ? 'flex items-center gap-3 p-2 hover:bg-base-200 rounded'
                      : 'card card-compact bg-base-200 hover:bg-base-300'
                  } transition-colors ${
                    selectedTabs.has(tab.id) ? 'ring-2 ring-primary' : ''
                  }`}
                >
                  {viewMode === 'compact' ? (
                    <>
                      <input
                        type="checkbox"
                        checked={selectedTabs.has(tab.id)}
                        onChange={(e) => {
                          const newSelected = new Set(selectedTabs);
                          if (e.target.checked) {
                            newSelected.add(tab.id);
                          } else {
                            newSelected.delete(tab.id);
                          }
                          setSelectedTabs(newSelected);
                        }}
                        className="checkbox checkbox-sm"
                      />
                      {tab.icon && (
                        <img src={tab.icon} alt="" className="w-4 h-4" />
                      )}
                      <div className="flex-1 min-w-0">
                        <span className="font-medium text-sm truncate block">{tab.name}</span>
                      </div>
                      <div className="flex gap-1">
                        <button
                          onClick={() => handleTabAction('activate', tab.id)}
                          className="btn btn-ghost btn-xs"
                        >
                          <EyeIcon className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => handleTabAction('close', tab.id)}
                          className="btn btn-ghost btn-xs text-error"
                        >
                          <TrashIcon className="w-3 h-3" />
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="card-body">
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={selectedTabs.has(tab.id)}
                          onChange={(e) => {
                            const newSelected = new Set(selectedTabs);
                            if (e.target.checked) {
                              newSelected.add(tab.id);
                            } else {
                              newSelected.delete(tab.id);
                            }
                            setSelectedTabs(newSelected);
                          }}
                          className="checkbox checkbox-sm"
                        />
                        
                        {tab.icon && (
                          <img src={tab.icon} alt="" className="w-5 h-5 flex-shrink-0" />
                        )}
                        
                        <div className="flex-1 min-w-0">
                          <h4 className="font-medium text-sm truncate">{tab.name}</h4>
                          <p className="text-xs text-base-content/60 truncate">{tab.url}</p>
                          
                          <div className="flex items-center gap-2 mt-2">
                            <span className={`badge badge-xs ${
                              tab.status === 'active' ? 'badge-success' : 
                              tab.status === 'pinned' ? 'badge-info' : 'badge-warning'
                            }`}>
                              {tab.status}
                            </span>
                            
                            {tab.workspace && (
                              <span className="badge badge-ghost badge-xs">
                                {tab.workspace}
                              </span>
                            )}
                            
                            {tab.tags.length > 0 && (
                              <span className="badge badge-outline badge-xs">
                                <TagIcon className="w-2 h-2 mr-1" />
                                {tab.tags.length}
                              </span>
                            )}
                          </div>
                        </div>
                        
                        <div className="flex gap-1">
                          <button
                            onClick={() => handleTabAction('activate', tab.id)}
                            className="btn btn-ghost btn-xs"
                          >
                            <EyeIcon className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => handleTabAction('suspend', tab.id)}
                            className="btn btn-ghost btn-xs"
                          >
                            <PauseIcon className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => handleTabAction('close', tab.id)}
                            className="btn btn-ghost btn-xs text-error"
                          >
                            <TrashIcon className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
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
    </div>
  );
}