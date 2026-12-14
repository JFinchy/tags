'use client';

import {
  AdjustmentsHorizontalIcon,
  ArrowsRightLeftIcon,
  Bars3Icon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClipboardDocumentIcon,
  Cog6ToothIcon,
  CommandLineIcon,
  DocumentDuplicateIcon,
  EyeIcon,
  FunnelIcon,
  MagnifyingGlassIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  Squares2X2Icon,
  TagIcon,
  TrashIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import type { ExtensionTab } from '@tag-manager/core';
import {
  ChangeEvent,
  type DragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useTagManager } from '../../../contexts/TagManagerContext';
import { useDomainEmoji } from '../../../hooks/useDomainEmoji';
import { Card } from '../../ui/card';

interface WorkspaceManagerContentProps {
  onOpenTabSearch?: () => void;
  onClose?: () => void;
}

export function WorkspaceManagerContent({
  onOpenTabSearch,
  onClose,
}: WorkspaceManagerContentProps) {
  const {
    tabs,
    workspaces,
    activeWorkspace: activeWorkspaceId,
    switchWorkspace,
    activateTab,
    closeTabs,
    suspendTab,
    pinTab,
    tags: availableTagsList,
    addTagToTab,
    createTag,
    archivedTabs,
    archiveTab,
    restoreArchivedTab,
    deleteArchivedTab,
  } = useTagManager();

  const { getEmoji } = useDomainEmoji();
  const [showSettings, setShowSettings] = useState(false);
  const [showTagDialog, setShowTagDialog] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [customTagName, setCustomTagName] = useState('');
  const [customTagColor, setCustomTagColor] = useState('#3B82F6');
  const [otherWorkspacesExpanded, setOtherWorkspacesExpanded] = useState(false);
  const [expandedOtherWorkspace, setExpandedOtherWorkspace] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'alphabetical' | 'memory' | 'status'>('recent');
  const [filterBy, setFilterBy] = useState<'all' | 'active' | 'suspended' | 'pinned'>('all');
  const [viewMode, setViewMode] = useState<'detailed' | 'compact'>('detailed');
  const [draggedTab, setDraggedTab] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const [isManuallyArranged, setIsManuallyArranged] = useState(false);
  const [customTabOrder, setCustomTabOrder] = useState<number[]>([]);

  // Command System State
  const [commandInput, setCommandInput] = useState('');
  const [commandFocused, setCommandFocused] = useState(false);
  const [commandSuggestions, setCommandSuggestions] = useState<any[]>([]);
  const [selectedSuggestion, setSelectedSuggestion] = useState(0);
  const [selectedTabIds, setSelectedTabIds] = useState<number[]>([]);
  const commandInputRef = useRef<HTMLInputElement>(null);

  const currentWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) ||
    workspaces[0] || { name: 'Default', tabs: [], icon: '💼' };
  const otherWorkspaces = workspaces.filter((w) => w.id !== activeWorkspaceId);

  // Filter and sort tabs
  const filteredAndSortedTabs = (() => {
    // In real extension, tabs are provided by ExtensionService.getAllTabs()
    // We filter them by workspace if the workspace object contains tab IDs or if the tab has a workspaceId
    // For now, assume 'tabs' contains all tabs and we might need to filter
    const workspaceTabs = tabs; // In real logic, filter by currentWorkspace.id if applicable

    const filtered = workspaceTabs.filter((tab) => {
      const matchesSearch =
        tab.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        tab.url.toLowerCase().includes(searchQuery.toLowerCase()) ||
        tab.tags.some((tag) => tag.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesFilter =
        filterBy === 'all' ||
        (filterBy === 'active' && tab.status === 'active') ||
        (filterBy === 'suspended' && tab.status === 'suspended') ||
        (filterBy === 'pinned' && tab.status === 'pinned');

      return matchesSearch && matchesFilter;
    });

    if (isManuallyArranged && customTabOrder.length > 0) {
      const orderedTabs: ExtensionTab[] = [];
      const remainingTabs = [...filtered];

      customTabOrder.forEach((tabId) => {
        const tabIndex = remainingTabs.findIndex((tab) => tab.id === tabId);
        if (tabIndex !== -1) {
          orderedTabs.push(remainingTabs.splice(tabIndex, 1)[0]);
        }
      });

      orderedTabs.push(...remainingTabs);
      return orderedTabs;
    }

    return filtered.sort((a, b) => {
      switch (sortBy) {
        case 'alphabetical':
          return a.title.localeCompare(b.title);
        case 'status':
          return a.status.localeCompare(b.status);
        case 'recent':
        default:
          return b.lastAccessed.localeCompare(a.lastAccessed);
      }
    });
  })();

  const handleDragStart = (e: DragEvent, tabId: number) => {
    setDraggedTab(tabId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', tabId.toString());
  };

  const handleDragOver = (e: DragEvent, index?: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (typeof index === 'number') {
      setDragOverIndex(index);
    }
  };

  const handleDragLeave = () => {
    setDragOverIndex(null);
  };

  const handleDrop = (e: DragEvent, targetIndex: number) => {
    e.preventDefault();
    setDragOverIndex(null);

    if (draggedTab === null) return;

    const draggedTabIndex = filteredAndSortedTabs.findIndex((tab) => tab.id === draggedTab);
    if (draggedTabIndex === -1 || draggedTabIndex === targetIndex) {
      setDraggedTab(null);
      return;
    }

    const newOrder = [...filteredAndSortedTabs];
    const [movedTab] = newOrder.splice(draggedTabIndex, 1);
    newOrder.splice(targetIndex, 0, movedTab);

    const newCustomOrder = newOrder.map((tab) => tab.id);
    setCustomTabOrder(newCustomOrder);
    setIsManuallyArranged(true);
    setDraggedTab(null);
  };

  const resetToAutomaticSorting = () => {
    setIsManuallyArranged(false);
    setCustomTabOrder([]);
  };

  const handleBulkAction = (action: string) => {
    switch (action) {
      case 'select-all': {
        const allTabIds = filteredAndSortedTabs.map((tab) => tab.id);
        setSelectedTabIds(selectedTabIds.length === allTabIds.length ? [] : allTabIds);
        break;
      }
      case 'suspend':
        for (const id of selectedTabIds) suspendTab(id);
        break;
      case 'activate':
        if (selectedTabIds.length === 1) activateTab(selectedTabIds[0]);
        break;
      case 'archive':
        for (const id of selectedTabIds) archiveTab(id);
        setSelectedTabIds([]);
        break;
      case 'close':
        closeTabs(selectedTabIds);
        setSelectedTabIds([]);
        break;
      case 'assign-tag-custom':
        setShowTagDialog(true);
        break;
    }
  };

  const handleCreateCustomTag = async () => {
    if (!customTagName.trim()) return;
    await createTag(customTagName, customTagColor);
    if (selectedTabIds.length > 0) {
      for (const tabId of selectedTabIds) {
        await addTagToTab(tabId, customTagName);
      }
    }
    setShowTagDialog(false);
    setCustomTagName('');
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'active':
        return <span className="badge badge-success badge-sm">Active</span>;
      case 'pinned':
        return <span className="badge badge-primary badge-sm">Pinned</span>;
      case 'suspended':
        return <span className="badge badge-outline badge-sm">Suspended</span>;
      default:
        return null;
    }
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Command Bar */}
      <div className="p-4 border-b border-base-300">
        <div className="relative">
          <CommandLineIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-primary" />
          <input
            ref={commandInputRef}
            type="text"
            placeholder="Type / for commands • /tag to work with tags • /selected tag <name> to assign tags"
            className={`input input-bordered w-full pl-12 pr-4 ${commandFocused ? 'input-primary' : ''}`}
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            onFocus={() => setCommandFocused(true)}
            onBlur={() => setCommandFocused(false)}
          />
        </div>

        {selectedTabIds.length > 0 && (
          <div className="mt-2 flex items-center gap-2">
            <span className="badge badge-primary">{selectedTabIds.length} selected</span>
            <button className="btn btn-ghost btn-xs" onClick={() => setSelectedTabIds([])}>
              Clear
            </button>
            <button className="btn btn-warning btn-xs" onClick={() => handleBulkAction('archive')}>
              Archive
            </button>
            <button className="btn btn-error btn-xs" onClick={() => handleBulkAction('close')}>
              Close All
            </button>
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        {/* Current Workspace */}
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold flex items-center gap-2">
              <span className="text-2xl">{currentWorkspace.icon}</span>
              {currentWorkspace.name}
              <span className="badge badge-outline">{filteredAndSortedTabs.length} tabs</span>
            </h2>
            <div className="flex gap-2">
              <button
                onClick={() => setViewMode(viewMode === 'detailed' ? 'compact' : 'detailed')}
                className="btn btn-ghost btn-sm"
              >
                {viewMode === 'detailed' ? (
                  <Bars3Icon className="h-4 w-4" />
                ) : (
                  <Squares2X2Icon className="h-4 w-4" />
                )}
              </button>
              <div className="dropdown dropdown-end">
                <button tabIndex={0} className="btn btn-primary btn-sm gap-2">
                  <AdjustmentsHorizontalIcon className="h-4 w-4" />
                  Actions
                </button>
                <ul
                  tabIndex={0}
                  className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-56"
                >
                  <li>
                    <a onClick={() => handleBulkAction('select-all')}>Select/Unselect All</a>
                  </li>
                  <li>
                    <a onClick={() => handleBulkAction('suspend')}>Suspend Selected</a>
                  </li>
                  <li>
                    <a onClick={() => handleBulkAction('assign-tag-custom')}>Tag Selected...</a>
                  </li>
                  <li>
                    <a onClick={() => handleBulkAction('archive')}>Archive Selected</a>
                  </li>
                  <li className="text-error">
                    <a onClick={() => handleBulkAction('close')}>Close Selected</a>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          {/* Search and Filter */}
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1 relative">
              <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-base-content/50" />
              <input
                type="text"
                placeholder="Search tabs..."
                className="input input-bordered w-full pl-10"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <div className="flex gap-2">
              <select
                className="select select-bordered select-sm"
                value={filterBy}
                onChange={(e) => setFilterBy(e.target.value as any)}
              >
                <option value="all">All Tabs</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="pinned">Pinned</option>
              </select>
              <select
                className="select select-bordered select-sm"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
              >
                <option value="recent">Recent</option>
                <option value="alphabetical">A-Z</option>
                <option value="status">Status</option>
              </select>
            </div>
          </div>

          {/* Tabs List */}
          <div className="space-y-2">
            {filteredAndSortedTabs.length === 0 ? (
              <div className="card bg-base-100 border border-base-300">
                <div className="card-body p-8 text-center text-base-content/50 italic">
                  No tabs found in this workspace
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                {filteredAndSortedTabs.map((tab, index) => (
                  <Card
                    key={tab.id}
                    className={`w-full transition-all cursor-pointer border-transparent ${
                      selectedTabIds.includes(tab.id)
                        ? 'bg-primary/10 border-primary/30 ring-1 ring-primary/20'
                        : 'bg-base-200/50 hover:bg-base-200'
                    }`}
                    onClick={() => {
                      setSelectedTabIds((prev) =>
                        prev.includes(tab.id)
                          ? prev.filter((id) => id !== tab.id)
                          : [...prev, tab.id]
                      );
                    }}
                    draggable
                    onDragStart={(e) => handleDragStart(e, tab.id)}
                  >
                    <div
                      className={`flex items-center justify-between ${viewMode === 'detailed' ? 'p-2' : 'p-1.5'} gap-3`}
                    >
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        <div className="text-lg shrink-0">{getEmoji(tab.url)}</div>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium truncate text-sm leading-tight">
                            {tab.title}
                          </div>
                          {viewMode === 'detailed' && (
                            <div className="text-[10px] opacity-50 truncate font-mono">
                              {tab.url}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {getStatusBadge(tab.status)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          className="btn btn-ghost btn-xs btn-square h-7 w-7"
                          title="Focus"
                          onClick={(e) => {
                            e.stopPropagation();
                            activateTab(tab.id);
                          }}
                        >
                          👁️
                        </button>
                        <button
                          className="btn btn-ghost btn-xs btn-square h-7 w-7"
                          title="Archive"
                          onClick={(e) => {
                            e.stopPropagation();
                            archiveTab(tab.id);
                          }}
                        >
                          📦
                        </button>
                        <button
                          className="btn btn-ghost btn-xs btn-square h-7 w-7 text-error hover:bg-error/20"
                          title="Close"
                          onClick={(e) => {
                            e.stopPropagation();
                            closeTabs([tab.id]);
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Archived Tabs */}
        <div className="space-y-3">
          <div className="flex items-center justify-between border-t border-base-300 pt-4">
            <h3 className="text-lg font-medium text-base-content/70 flex items-center gap-2">
              📦 Archived Tabs
              <span className="badge badge-sm badge-ghost">{archivedTabs.length}</span>
            </h3>
            <button className="btn btn-ghost btn-xs" onClick={() => setShowArchived(!showArchived)}>
              {showArchived ? 'Hide' : 'Show'}
            </button>
          </div>

          {showArchived && (
            <div className="space-y-2">
              {archivedTabs.length === 0 ? (
                <div className="text-center py-4 text-base-content/40 text-sm italic">
                  No archived tabs
                </div>
              ) : (
                archivedTabs.map((arc) => (
                  <div
                    key={arc.id}
                    className="p-3 bg-base-200 rounded-lg flex items-center justify-between group"
                  >
                    <div className="flex items-center gap-3 flex-1 min-w-0">
                      <div className="text-lg">{getEmoji(arc.url)}</div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium truncate text-sm">{arc.title}</div>
                        <div className="text-xs opacity-50 truncate">
                          Archived: {new Date(arc.archivedAt).toLocaleDateString()}
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        className="btn btn-success btn-xs"
                        onClick={() => restoreArchivedTab(arc.id)}
                      >
                        Restore
                      </button>
                      <button
                        className="btn btn-ghost btn-xs text-error"
                        onClick={() => deleteArchivedTab(arc.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Other Workspaces */}
        <div className="space-y-3">
          <div className="flex items-center justify-between border-t border-base-300 pt-4">
            <h3 className="text-lg font-medium text-base-content/70">Other Workspaces</h3>
            <button
              className="btn btn-ghost btn-xs"
              onClick={() => setOtherWorkspacesExpanded(!otherWorkspacesExpanded)}
            >
              {otherWorkspacesExpanded ? 'Collapse' : 'Expand'}
            </button>
          </div>

          {otherWorkspacesExpanded && (
            <div className="grid grid-cols-1 gap-2">
              {otherWorkspaces.map((ws) => (
                <div
                  key={ws.id}
                  className="p-3 bg-base-200 rounded-lg flex items-center justify-between hover:bg-base-300 cursor-pointer"
                  onClick={() => switchWorkspace(ws.id)}
                >
                  <div className="flex items-center gap-3">
                    <span className="text-xl">{ws.icon || '📁'}</span>
                    <div>
                      <div className="font-medium">{ws.name}</div>
                      <div className="text-xs opacity-50">{ws.tabCount || 0} tabs</div>
                    </div>
                  </div>
                  <button className="btn btn-outline btn-xs">Switch</button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Tag Dialog */}
      {showTagDialog && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100]">
          <div className="bg-base-100 p-6 rounded-xl shadow-2xl w-80">
            <h3 className="text-lg font-bold mb-4">Add Tag</h3>
            <input
              type="text"
              className="input input-bordered w-full mb-4"
              placeholder="Tag name..."
              value={customTagName}
              onChange={(e) => setCustomTagName(e.target.value)}
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button className="btn btn-ghost btn-sm" onClick={() => setShowTagDialog(false)}>
                Cancel
              </button>
              <button className="btn btn-primary btn-sm" onClick={handleCreateCustomTag}>
                Add
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
