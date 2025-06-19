'use client';

import { useState } from 'react';
import { 
  MagnifyingGlassIcon, 
  Squares2X2Icon, 
  ListBulletIcon, 
  FunnelIcon,
  ClockIcon,
  StarIcon,
  TagIcon,
  ArrowsRightLeftIcon,
  PlayIcon,
  PauseIcon,
  XMarkIcon,
  EllipsisVerticalIcon,
  Bars3Icon
} from '@heroicons/react/24/outline';

interface Tab {
  id: string;
  name: string;
  url: string;
  icon: string;
  favicon?: string;
  workspace: string;
  status: 'active' | 'suspended';
  lastAccessed: string;
  memoryUsage: string;
  tags: string[];
  isPinned: boolean;
}

interface Workspace {
  id: string;
  name: string;
  color: string;
  tabCount: number;
}

interface SearchTerm {
  id: string;
  text: string;
  isExclude: boolean;
}

interface TabSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  tabs?: Tab[];
  workspaces?: Workspace[];
  onTabAction?: (action: string, tabId: string) => void;
  onBulkAction?: (action: string, tabIds: string[]) => void;
}

const mockWorkspaces: Workspace[] = [
  { id: '1', name: 'Work', color: 'bg-blue-500', tabCount: 8 },
  { id: '2', name: 'Personal', color: 'bg-green-500', tabCount: 12 },
  { id: '3', name: 'Learning', color: 'bg-purple-500', tabCount: 6 }
];

const mockTabs: Tab[] = [
  {
    id: '1',
    name: 'GitHub Issues - Project Repository',
    url: 'github.com/user/project/issues',
    icon: '🐙',
    workspace: 'Work',
    status: 'active',
    lastAccessed: '2 min ago',
    memoryUsage: '24.4 MB',
    tags: ['Development', 'Work'],
    isPinned: true
  },
  {
    id: '2',
    name: 'Figma - Design System',
    url: 'figma.com/design/system',
    icon: '🎨',
    workspace: 'Work',
    status: 'active',
    lastAccessed: '5 min ago',
    memoryUsage: '97.7 MB',
    tags: ['Design', 'Work'],
    isPinned: false
  },
  {
    id: '3',
    name: 'Twitter',
    url: 'twitter.com',
    icon: '🐦',
    workspace: 'Personal',
    status: 'suspended',
    lastAccessed: '1 hour ago',
    memoryUsage: '73.2 MB',
    tags: ['Social Media', 'News'],
    isPinned: false
  },
  {
    id: '4',
    name: 'React Documentation',
    url: 'react.dev/docs',
    icon: '⚛️',
    workspace: 'Learning',
    status: 'suspended',
    lastAccessed: '2 hours ago',
    memoryUsage: '32.1 MB',
    tags: ['Development', 'Learning'],
    isPinned: false
  }
];

const tagColors: Record<string, string> = {
  'Development': 'badge-accent',
  'Work': 'badge-primary',
  'Personal': 'badge-secondary',
  'Design': 'badge-secondary',
  'Productivity': 'badge-primary',
  'Social Media': 'badge-info',
  'News': 'badge-success',
  'Learning': 'badge-warning',
  'Video': 'badge-error'
};

type FilterMode = 'all' | 'active' | 'suspended' | 'pinned';
type ViewMode = 'detailed' | 'grid' | 'compact';

export default function TabSearchModal({ 
  isOpen, 
  onClose, 
  tabs = mockTabs,
  workspaces = mockWorkspaces,
  onTabAction,
  onBulkAction 
}: TabSearchModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchTerms, setSearchTerms] = useState<SearchTerm[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>('compact');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>('all');
  const [selectedTabs, setSelectedTabs] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<'name' | 'lastAccessed' | 'memory' | 'workspace'>('lastAccessed');

  const filteredTabs = tabs.filter(tab => {
    const matchesCurrentSearch = 
      !searchQuery || 
      tab.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tab.url.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tab.tags.some(tag => tag.toLowerCase().includes(searchQuery.toLowerCase()));
    
    const includeTerms = searchTerms.filter(term => !term.isExclude);
    const matchesIncludeTerms = includeTerms.length === 0 || includeTerms.every(term => {
      const termLower = term.text.toLowerCase();
      return tab.name.toLowerCase().includes(termLower) ||
             tab.url.toLowerCase().includes(termLower) ||
             tab.tags.some(tag => tag.toLowerCase().includes(termLower));
    });
    
    const excludeTerms = searchTerms.filter(term => term.isExclude);
    const matchesExcludeTerms = excludeTerms.length === 0 || !excludeTerms.some(term => {
      const termLower = term.text.toLowerCase();
      return tab.name.toLowerCase().includes(termLower) ||
             tab.url.toLowerCase().includes(termLower) ||
             tab.tags.some(tag => tag.toLowerCase().includes(termLower));
    });
    
    const matchesFilter = 
      filterMode === 'all' ||
      (filterMode === 'active' && tab.status === 'active') ||
      (filterMode === 'suspended' && tab.status === 'suspended') ||
      (filterMode === 'pinned' && tab.isPinned);
    
    const matchesWorkspace = 
      selectedWorkspace === 'all' || tab.workspace === selectedWorkspace;
    
    return matchesCurrentSearch && matchesIncludeTerms && matchesExcludeTerms && matchesFilter && matchesWorkspace;
  });

  const sortedTabs = [...filteredTabs].sort((a, b) => {
    switch (sortBy) {
      case 'name':
        return a.name.localeCompare(b.name);
      case 'memory':
        return parseFloat(b.memoryUsage) - parseFloat(a.memoryUsage);
      case 'workspace':
        return a.workspace.localeCompare(b.workspace);
      case 'lastAccessed':
      default:
        return 0;
    }
  });

  const toggleTabSelection = (tabId: string) => {
    setSelectedTabs(prev => 
      prev.includes(tabId) 
        ? prev.filter(id => id !== tabId)
        : [...prev, tabId]
    );
  };

  const handleBulkAction = (action: 'suspend' | 'activate' | 'close' | 'move') => {
    if (onBulkAction) {
      onBulkAction(action, selectedTabs);
    } else {
      console.log(`${action} tabs:`, selectedTabs);
    }
    setSelectedTabs([]);
  };

  const handleTabAction = (action: string, tabId: string) => {
    if (onTabAction) {
      onTabAction(action, tabId);
    } else {
      console.log(`${action} tab:`, tabId);
    }
  };

  const getTabStatusIcon = (tab: Tab) => {
    if (tab.isPinned) return '📌';
    if (tab.status === 'active') return <PlayIcon className="w-3 h-3 text-success" />;
    return <PauseIcon className="w-3 h-3 text-base-content/50" />;
  };

  const handleSearchKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      const query = searchQuery.trim();
      const isExclude = query.startsWith('-');
      const text = isExclude ? query.slice(1) : query;
      
      if (!searchTerms.some(term => term.text === text)) {
        const newTerm: SearchTerm = {
          id: Math.random().toString(36).substr(2, 9),
          text: text,
          isExclude: isExclude
        };
        setSearchTerms(prev => [...prev, newTerm]);
      }
      setSearchQuery('');
    }
  };

  const removeSearchTerm = (termId: string) => {
    setSearchTerms(prev => prev.filter(t => t.id !== termId));
  };

  const toggleSearchTerm = (termId: string) => {
    setSearchTerms(prev => prev.map(term => 
      term.id === termId ? { ...term, isExclude: !term.isExclude } : term
    ));
  };

  if (!isOpen) return null;

  return (
    <div className="modal modal-open">
      <div className="modal-box max-w-6xl max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold">Tab Search</h1>
            <p className="text-sm text-base-content/70">
              Search and manage tabs across all workspaces
            </p>
          </div>
          
          <button 
            onClick={onClose}
            className="btn btn-ghost btn-square btn-sm"
          >
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Search Bar */}
        <div className="mb-6">
          <div className="relative">
            <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-base-content/50" />
            <input
              type="text"
              placeholder="Search tabs... (use -term to exclude)"
              className={`input input-bordered w-full pl-10 ${
                searchQuery.startsWith('-') ? 'border-error' : ''
              }`}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyPress={handleSearchKeyPress}
            />
            {searchQuery.startsWith('-') && (
              <div className="absolute right-3 top-1/2 transform -translate-y-1/2 text-xs text-error">
                Exclude mode
              </div>
            )}
          </div>
          
          {/* Search Terms */}
          {searchTerms.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-3">
              {searchTerms.map((term) => (
                <div 
                  key={term.id}
                  className={`badge gap-2 ${
                    term.isExclude ? 'badge-error' : 'badge-primary'
                  }`}
                >
                  <button
                    onClick={() => toggleSearchTerm(term.id)}
                    className="btn btn-ghost btn-xs p-0 min-h-0 h-4 w-4"
                  >
                    {term.isExclude ? '-' : '+'}
                  </button>
                  <span>{term.text}</span>
                  <button
                    onClick={() => removeSearchTerm(term.id)}
                    className="btn btn-ghost btn-xs p-0 min-h-0 h-4 w-4"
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
        </div>

        {/* Filters and Controls */}
        <div className="flex flex-wrap items-center gap-4 mb-6">
          {/* Quick Filters */}
          <div className="flex gap-1">
            {(['all', 'active', 'suspended', 'pinned'] as FilterMode[]).map((filter) => (
              <button
                key={filter}
                onClick={() => setFilterMode(filter)}
                className={`btn btn-sm ${filterMode === filter ? 'btn-primary' : 'btn-ghost'}`}
              >
                {filter === 'all' && 'All Tabs'}
                {filter === 'active' && (
                  <>
                    <PlayIcon className="w-3 h-3" />
                    Active
                  </>
                )}
                {filter === 'suspended' && (
                  <>
                    <PauseIcon className="w-3 h-3" />
                    Suspended
                  </>
                )}
                {filter === 'pinned' && <>📌 Pinned</>}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {/* Workspace Filter */}
            <select 
              className="select select-bordered select-sm"
              value={selectedWorkspace}
              onChange={(e) => setSelectedWorkspace(e.target.value)}
            >
              <option value="all">All Workspaces</option>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.name}>
                  {workspace.name}
                </option>
              ))}
            </select>

            {/* Sort */}
            <select 
              className="select select-bordered select-sm"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
            >
              <option value="lastAccessed">Sort by Recent</option>
              <option value="name">Sort by Name</option>
              <option value="memory">Sort by Memory</option>
              <option value="workspace">Sort by Workspace</option>
            </select>

            {/* View Mode */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => setViewMode('detailed')}
                className={`btn btn-square btn-sm ${viewMode === 'detailed' ? 'btn-primary' : 'btn-ghost'}`}
                title="Detailed View"
              >
                <ListBulletIcon className="h-4 w-4" />
              </button>
              <button
                onClick={() => setViewMode('compact')}
                className={`btn btn-square btn-sm ${viewMode === 'compact' ? 'btn-primary' : 'btn-ghost'}`}
                title="Compact View"
              >
                <Bars3Icon className="h-4 w-4" />
              </button>
              <button
                onClick={() => setViewMode('grid')}
                className={`btn btn-square btn-sm ${viewMode === 'grid' ? 'btn-primary' : 'btn-ghost'}`}
                title="Grid View"
              >
                <Squares2X2Icon className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Results Header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold">
              {sortedTabs.length} tab{sortedTabs.length !== 1 ? 's' : ''} found
            </h2>
            {selectedTabs.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-sm text-base-content/70">
                  {selectedTabs.length} selected
                </span>
                <button
                  className="btn btn-sm btn-outline"
                  onClick={() => handleBulkAction('suspend')}
                >
                  <PauseIcon className="w-4 h-4" />
                  Suspend
                </button>
                <button
                  className="btn btn-sm btn-outline"
                  onClick={() => handleBulkAction('activate')}
                >
                  <PlayIcon className="w-4 h-4" />
                  Activate
                </button>
                <button
                  className="btn btn-sm btn-outline"
                  onClick={() => handleBulkAction('move')}
                >
                  <ArrowsRightLeftIcon className="w-4 h-4" />
                  Move
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Content */}
        <div className="max-h-[calc(90vh-350px)] overflow-y-auto">
          {/* Tabs List */}
          {viewMode === 'compact' ? (
            <div className="space-y-1">
              {/* Compact table header */}
              <div className="hidden md:grid grid-cols-12 gap-2 px-3 py-2 text-xs font-medium text-base-content/70 border-b border-base-300">
                <div className="col-span-1"></div>
                <div className="col-span-4">Tab</div>
                <div className="col-span-2">Tags</div>
                <div className="col-span-2">Workspace</div>
                <div className="col-span-2">Last Accessed</div>
                <div className="col-span-1">Actions</div>
              </div>
              
              {sortedTabs.map((tab) => (
                <div
                  key={tab.id}
                  className={`grid grid-cols-12 gap-2 items-center p-3 rounded-lg bg-base-200 hover:bg-base-300 transition-colors ${
                    selectedTabs.includes(tab.id) ? 'ring-2 ring-primary' : ''
                  }`}
                >
                  <div className="col-span-1 flex items-center gap-2">
                    <input 
                      type="checkbox" 
                      className="checkbox checkbox-xs"
                      checked={selectedTabs.includes(tab.id)}
                      onChange={() => toggleTabSelection(tab.id)}
                    />
                    <div className="text-sm">{tab.icon}</div>
                  </div>
                  
                  <div className="col-span-4 min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-medium truncate text-sm">{tab.name}</h3>
                      {getTabStatusIcon(tab)}
                    </div>
                    <div className="text-xs text-base-content/60 truncate font-mono">
                      {tab.url}
                    </div>
                  </div>
                  
                  <div className="col-span-2 flex gap-1 flex-wrap">
                    {tab.tags.map((tag) => (
                      <span 
                        key={tag}
                        className={`badge badge-xs ${tagColors[tag] || 'badge-neutral'}`}
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                  
                  <div className="col-span-2 flex items-center gap-2 text-sm">
                    <span className={`w-2 h-2 rounded-full ${workspaces.find(w => w.name === tab.workspace)?.color || 'bg-gray-500'}`}></span>
                    <span className="truncate">{tab.workspace}</span>
                  </div>
                  
                  <div className="col-span-2 text-xs text-base-content/60">
                    <div>{tab.lastAccessed}</div>
                    <div className="text-base-content/50">{tab.memoryUsage}</div>
                  </div>
                  
                  <div className="col-span-1">
                    <div className="dropdown dropdown-end">
                      <button tabIndex={0} className="btn btn-ghost btn-square btn-xs">
                        <EllipsisVerticalIcon className="h-3 w-3" />
                      </button>
                      <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-44">
                        <li><a onClick={() => handleTabAction(tab.status === 'active' ? 'suspend' : 'activate', tab.id)}>
                          {tab.status === 'active' ? <PauseIcon className="h-3 w-3" /> : <PlayIcon className="h-3 w-3" />}
                          {tab.status === 'active' ? 'Suspend' : 'Activate'}
                        </a></li>
                        <li><a onClick={() => handleTabAction('move', tab.id)}>
                          <ArrowsRightLeftIcon className="h-3 w-3" />
                          Move to Workspace
                        </a></li>
                        <li><a onClick={() => handleTabAction('tag', tab.id)}>
                          <TagIcon className="h-3 w-3" />
                          Edit Tags
                        </a></li>
                        <li><a onClick={() => handleTabAction('close', tab.id)} className="text-error">
                          <XMarkIcon className="h-3 w-3" />
                          Close Tab
                        </a></li>
                      </ul>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className={viewMode === 'detailed' ? 'space-y-2' : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4'}>
              {sortedTabs.map((tab) => (
                <div
                  key={tab.id}
                  className={`card bg-base-200 shadow-sm hover:shadow-md transition-all ${
                    selectedTabs.includes(tab.id) ? 'ring-2 ring-primary' : ''
                  }`}
                >
                  <div className="card-body p-4">
                    <div className="flex items-start gap-3">
                      <input 
                        type="checkbox" 
                        className="checkbox checkbox-sm mt-1"
                        checked={selectedTabs.includes(tab.id)}
                        onChange={() => toggleTabSelection(tab.id)}
                      />
                      
                      <div className="text-xl">{tab.icon}</div>
                      
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <h3 className="font-medium truncate text-sm">{tab.name}</h3>
                          {getTabStatusIcon(tab)}
                        </div>
                        
                        <div className="text-xs text-base-content/70 truncate mb-2">
                          {tab.url}
                        </div>
                        
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2">
                            <span className={`w-2 h-2 rounded-full ${workspaces.find(w => w.name === tab.workspace)?.color || 'bg-gray-500'}`}></span>
                            <span>{tab.workspace}</span>
                          </div>
                          <span className="text-base-content/50">{tab.lastAccessed}</span>
                        </div>
                        
                        <div className="flex items-center justify-between mt-2">
                          <div className="flex gap-1">
                            {tab.tags.map((tag) => (
                              <span 
                                key={tag}
                                className={`badge badge-xs ${tagColors[tag] || 'badge-neutral'}`}
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                          <span className="text-xs text-base-content/50">{tab.memoryUsage}</span>
                        </div>
                      </div>
                      
                      <div className="dropdown dropdown-end">
                        <button tabIndex={0} className="btn btn-ghost btn-square btn-xs">
                          <EllipsisVerticalIcon className="h-3 w-3" />
                        </button>
                        <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-44">
                          <li><a onClick={() => handleTabAction(tab.status === 'active' ? 'suspend' : 'activate', tab.id)}>
                            {tab.status === 'active' ? <PauseIcon className="h-3 w-3" /> : <PlayIcon className="h-3 w-3" />}
                            {tab.status === 'active' ? 'Suspend' : 'Activate'}
                          </a></li>
                          <li><a onClick={() => handleTabAction('move', tab.id)}>
                            <ArrowsRightLeftIcon className="h-3 w-3" />
                            Move to Workspace
                          </a></li>
                          <li><a onClick={() => handleTabAction('tag', tab.id)}>
                            <TagIcon className="h-3 w-3" />
                            Edit Tags
                          </a></li>
                          <li><a onClick={() => handleTabAction('close', tab.id)} className="text-error">
                            <XMarkIcon className="h-3 w-3" />
                            Close Tab
                          </a></li>
                        </ul>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* No Results */}
          {sortedTabs.length === 0 && (
            <div className="text-center py-12">
              <div className="text-base-content/50 text-lg">No tabs found</div>
              <div className="text-base-content/30 text-sm mt-1">Try adjusting your search or filters</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}