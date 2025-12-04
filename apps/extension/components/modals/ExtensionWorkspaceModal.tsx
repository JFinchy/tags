import React, { useState, useEffect, useCallback } from 'react';
import { 
  XMarkIcon,
  PlusIcon,
  Cog6ToothIcon,
  TrashIcon,
  PencilIcon,
  PauseIcon,
  PlayIcon,
  ArrowsRightLeftIcon,
  EyeIcon,
  ClipboardDocumentIcon,
  MagnifyingGlassIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  FunnelIcon,
  TagIcon
} from '@heroicons/react/24/outline';
import browser from 'webextension-polyfill';
import { WorkspaceService, TabManager, EventEmitter } from '@tag-manager/core';

interface ExtensionTab {
  id: number;
  name: string;
  url: string;
  icon?: string;
  workspace: string;
  status: 'active' | 'suspended';
  lastAccessed: string;
  memoryUsage?: string;
  tags: string[];
  isPinned: boolean;
  windowId: number;
}

interface ExtensionWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onWorkspaceAction?: (action: string, workspaceId: string) => void;
}

export default function ExtensionWorkspaceModal({ 
  isOpen, 
  onClose,
  onWorkspaceAction 
}: ExtensionWorkspaceModalProps) {
  const [tabs, setTabs] = useState<ExtensionTab[]>([]);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [selectedTabs, setSelectedTabs] = useState<Set<number>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [isLoading, setIsLoading] = useState(false);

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
        workspace: 'default', // TODO: Get from storage
        status: tab.active ? 'active' : 'suspended',
        lastAccessed: new Date().toISOString(),
        tags: [], // TODO: Get from TagService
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
    if (isOpen) {
      loadTabs();
      loadWorkspaces();
    }
  }, [isOpen, loadTabs, loadWorkspaces]);

  // Handle tab actions
  const handleTabAction = async (action: string, tabId: number) => {
    try {
      switch (action) {
        case 'close':
          await browser.tabs.remove(tabId);
          break;
        case 'suspend':
          await browser.tabs.discard(tabId);
          break;
        case 'activate':
          await browser.tabs.update(tabId, { active: true });
          break;
        case 'pin':
          const tab = tabs.find(t => t.id === tabId);
          if (tab) {
            await browser.tabs.update(tabId, { pinned: !tab.isPinned });
          }
          break;
        default:
          console.log(`Action ${action} for tab ${tabId}`);
      }
      // Reload tabs after action
      await loadTabs();
    } catch (error) {
      console.error(`Error performing ${action} on tab ${tabId}:`, error);
    }
  };

  // Handle bulk actions
  const handleBulkAction = async (action: string) => {
    try {
      const tabIds = Array.from(selectedTabs);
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
      setSelectedTabs(new Set());
      await loadTabs();
    } catch (error) {
      console.error(`Error performing bulk ${action}:`, error);
    }
  };

  // Filter tabs based on search
  const filteredTabs = tabs.filter(tab => 
    tab.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    tab.url.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-base-100 rounded-lg shadow-xl w-[480px] max-h-[600px] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-base-300">
          <h2 className="text-xl font-semibold">🗂️ Workspace Manager</h2>
          <button 
            onClick={onClose}
            className="btn btn-ghost btn-sm btn-circle"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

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
            <div className={viewMode === 'grid' ? 'grid grid-cols-2 gap-2' : 'space-y-2'}>
              {filteredTabs.map((tab) => (
                <div 
                  key={tab.id}
                  className={`card card-compact bg-base-200 hover:bg-base-300 transition-colors ${
                    selectedTabs.has(tab.id) ? 'ring-2 ring-primary' : ''
                  }`}
                >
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
                        <img 
                          src={tab.icon} 
                          alt="" 
                          className="w-4 h-4 flex-shrink-0"
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display = 'none';
                          }}
                        />
                      )}
                      
                      <div className="flex-1 min-w-0">
                        <h4 className="font-medium text-sm truncate">{tab.name}</h4>
                        <p className="text-xs text-base-content/60 truncate">{tab.url}</p>
                        
                        <div className="flex items-center gap-1 mt-1">
                          {tab.isPinned && (
                            <span className="badge badge-info badge-xs">Pinned</span>
                          )}
                          <span className={`badge badge-xs ${
                            tab.status === 'active' ? 'badge-success' : 'badge-warning'
                          }`}>
                            {tab.status}
                          </span>
                          {tab.tags.length > 0 && (
                            <span className="badge badge-ghost badge-xs">
                              <TagIcon className="w-2 h-2 mr-1" />
                              {tab.tags.length}
                            </span>
                          )}
                        </div>
                      </div>
                      
                      <div className="dropdown dropdown-left">
                        <button className="btn btn-ghost btn-xs" tabIndex={0}>
                          ⋯
                        </button>
                        <ul className="dropdown-content menu p-2 shadow bg-base-100 rounded-box w-52">
                          <li>
                            <button onClick={() => handleTabAction('activate', tab.id)}>
                              <PlayIcon className="w-4 h-4" />
                              Activate
                            </button>
                          </li>
                          <li>
                            <button onClick={() => handleTabAction('suspend', tab.id)}>
                              <PauseIcon className="w-4 h-4" />
                              Suspend
                            </button>
                          </li>
                          <li>
                            <button onClick={() => handleTabAction('pin', tab.id)}>
                              Pin/Unpin
                            </button>
                          </li>
                          <li>
                            <button 
                              onClick={() => handleTabAction('close', tab.id)}
                              className="text-error"
                            >
                              <TrashIcon className="w-4 h-4" />
                              Close
                            </button>
                          </li>
                        </ul>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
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
            <button onClick={loadTabs} className="btn btn-ghost btn-xs">
              Refresh
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}