'use client';

import { useState } from 'react';
import Link from 'next/link';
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
  Cog6ToothIcon,
  Bars3Icon
} from '@heroicons/react/24/outline';
import { ThemeSelector } from '@tag-manager/ui';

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
    name: 'Notion - Personal Dashboard',
    url: 'notion.so/dashboard',
    icon: '📝',
    workspace: 'Personal',
    status: 'active',
    lastAccessed: '30 min ago',
    memoryUsage: '48.8 MB',
    tags: ['Productivity', 'Personal'],
    isPinned: true
  },
  {
    id: '5',
    name: 'React Documentation',
    url: 'react.dev/docs',
    icon: '⚛️',
    workspace: 'Learning',
    status: 'suspended',
    lastAccessed: '2 hours ago',
    memoryUsage: '32.1 MB',
    tags: ['Development', 'Learning'],
    isPinned: false
  },
  {
    id: '6',
    name: 'YouTube - Programming Tutorial',
    url: 'youtube.com/watch?v=tutorial',
    icon: '📺',
    workspace: 'Learning',
    status: 'active',
    lastAccessed: '15 min ago',
    memoryUsage: '156.3 MB',
    tags: ['Learning', 'Video'],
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

interface SearchTerm {
  id: string;
  text: string;
  isExclude: boolean;
}

export default function TabSearchPage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchTerms, setSearchTerms] = useState<SearchTerm[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>('detailed');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>('all');
  const [selectedTabs, setSelectedTabs] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<'name' | 'lastAccessed' | 'memory' | 'workspace'>('lastAccessed');

  // Get all unique tags from tabs
  const allTags = Array.from(new Set(mockTabs.flatMap(tab => tab.tags)));

  const filteredTabs = mockTabs.filter(tab => {
    // Check current search query
    const matchesCurrentSearch = 
      !searchQuery || 
      tab.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tab.url.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tab.tags.some(tag => tag.toLowerCase().includes(searchQuery.toLowerCase()));
    
    // Check include terms (must match ALL include terms)
    const includeTerms = searchTerms.filter(term => !term.isExclude);
    const matchesIncludeTerms = includeTerms.length === 0 || includeTerms.every(term => {
      const termLower = term.text.toLowerCase();
      return tab.name.toLowerCase().includes(termLower) ||
             tab.url.toLowerCase().includes(termLower) ||
             tab.tags.some(tag => tag.toLowerCase().includes(termLower));
    });
    
    // Check exclude terms (must NOT match any exclude terms)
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
        return 0; // Would need proper date comparison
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
    console.log(`${action} tabs:`, selectedTabs);
    setSelectedTabs([]);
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
      
      // Don't add if term already exists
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

  const toggleSearchTermType = (termId: string) => {
    setSearchTerms(prev => prev.map(term => 
      term.id === termId 
        ? { ...term, isExclude: !term.isExclude }
        : term
    ));
  };

  const clearAllFilters = () => {
    setSearchQuery('');
    setSearchTerms([]);
    setFilterMode('all');
    setSelectedWorkspace('all');
  };


  return (
    <div className="min-h-screen bg-base-100">
      {/* Header */}
      <header className="p-6 border-b border-base-300">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <h1 className="text-2xl font-bold">Tab Search</h1>
          </div>
          
          <div className="flex items-center gap-2">
            <Link href="/workspace-manager" className="btn btn-outline btn-sm gap-2">
              <ArrowsRightLeftIcon className="w-4 h-4" />
              Workspace Manager
            </Link>
            
            <Link href="/tag-manager" className="btn btn-ghost btn-square btn-sm" title="Tag Manager">
              <TagIcon className="w-4 h-4" />
            </Link>
            
            <button className="btn btn-ghost btn-square btn-sm" title="Settings">
              <Cog6ToothIcon className="w-4 h-4" />
            </button>
            
            <ThemeSelector className="btn-ghost btn-square btn-sm" />
          </div>
        </div>

        <div className="mt-4">
          <p className="text-base-content/70">Search and manage all your open tabs across workspaces</p>
        </div>

        {/* Search and Filters */}
        <div className="mt-6 space-y-4">
          <div className="flex gap-4 items-center flex-wrap">
            <div className="relative flex-1 min-w-0 max-w-md">
              <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-base-content/50" />
              <input
                type="text"
                placeholder="Search tabs... (Use -term to exclude, Press Enter)"
                className={`input input-bordered w-full pl-10 ${
                  searchQuery.startsWith('-') ? 'input-warning' : ''
                }`}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyPress={handleSearchKeyPress}
              />
              {searchQuery.startsWith('-') && (
                <div className="absolute right-3 top-1/2 transform -translate-y-1/2 text-xs text-warning">
                  Exclude mode
                </div>
              )}
            </div>
            
            <div className="flex items-center gap-2">
              <select
                className="select select-bordered select-sm"
                value={selectedWorkspace}
                onChange={e => setSelectedWorkspace(e.target.value)}
              >
                <option value="all">All Workspaces</option>
                {mockWorkspaces.map(workspace => (
                  <option key={workspace.id} value={workspace.name}>{workspace.name}</option>
                ))}
              </select>
              
              <select
                className="select select-bordered select-sm"
                value={sortBy}
                onChange={e => setSortBy(e.target.value as any)}
              >
                <option value="lastAccessed">Recent</option>
                <option value="name">Name</option>
                <option value="memory">Memory</option>
                <option value="workspace">Workspace</option>
              </select>

              {searchTerms.length > 0 && (
                <button 
                  onClick={clearAllFilters}
                  className="btn btn-sm btn-ghost text-error"
                >
                  Clear All
                </button>
              )}
            </div>
          </div>

          {/* Search Terms with Toggle Chips */}
          {searchTerms.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-medium">Active filters:</span>
              {searchTerms.map((term) => (
                <div 
                  key={term.id} 
                  className={`flex items-center gap-1 ${
                    term.isExclude 
                      ? 'badge badge-error' 
                      : 'badge badge-primary'
                  }`}
                >
                  <button 
                    onClick={() => toggleSearchTermType(term.id)}
                    className="btn btn-circle btn-ghost btn-xs hover:bg-transparent"
                    title={term.isExclude ? 'Click to include' : 'Click to exclude'}
                  >
                    {term.isExclude ? '−' : '+'}
                  </button>
                  <span>{term.text}</span>
                  <button 
                    onClick={() => removeSearchTerm(term.id)}
                    className="btn btn-circle btn-ghost btn-xs hover:bg-transparent"
                    title="Remove filter"
                  >
                    <XMarkIcon className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
          
          <div className="flex gap-2">
            {(['all', 'active', 'suspended', 'pinned'] as FilterMode[]).map((filter) => (
              <button
                key={filter}
                onClick={() => setFilterMode(filter)}
                className={`btn btn-sm ${filterMode === filter ? 'btn-primary' : 'btn-outline'}`}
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
                {filter === 'pinned' && (
                  <>
                    📌 Pinned
                  </>
                )}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="p-6">
        {/* Results Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-semibold">
              {sortedTabs.length} tab{sortedTabs.length !== 1 ? 's' : ''} found
            </h2>
            {searchTerms.length > 0 && (
              <div className="text-sm text-base-content/70">
                {searchTerms.filter(t => !t.isExclude).length > 0 && `${searchTerms.filter(t => !t.isExclude).length} include term${searchTerms.filter(t => !t.isExclude).length !== 1 ? 's' : ''}`}
                {searchTerms.filter(t => !t.isExclude).length > 0 && searchTerms.filter(t => t.isExclude).length > 0 && ' • '}
                {searchTerms.filter(t => t.isExclude).length > 0 && `${searchTerms.filter(t => t.isExclude).length} exclude term${searchTerms.filter(t => t.isExclude).length !== 1 ? 's' : ''}`}
              </div>
            )}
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
                <button
                  className="btn btn-sm btn-error btn-outline"
                  onClick={() => handleBulkAction('close')}
                >
                  <XMarkIcon className="w-4 h-4" />
                  Close
                </button>
              </div>
            )}
          </div>
          
          <div className="flex items-center gap-2">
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
                {/* Checkbox + Icon */}
                <div className="col-span-1 flex items-center gap-2">
                  <input 
                    type="checkbox" 
                    className="checkbox checkbox-xs"
                    checked={selectedTabs.includes(tab.id)}
                    onChange={() => toggleTabSelection(tab.id)}
                  />
                  <div className="text-sm">{tab.icon}</div>
                </div>
                
                {/* Tab Name + URL */}
                <div className="col-span-4 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-medium truncate text-sm">{tab.name}</h3>
                    {getTabStatusIcon(tab)}
                  </div>
                  <div className="text-xs text-base-content/60 truncate font-mono">
                    {tab.url}
                  </div>
                </div>
                
                {/* Tags */}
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
                
                {/* Workspace */}
                <div className="col-span-2 flex items-center gap-2 text-sm">
                  <span className={`w-2 h-2 rounded-full ${mockWorkspaces.find(w => w.name === tab.workspace)?.color || 'bg-gray-500'}`}></span>
                  <span className="truncate">{tab.workspace}</span>
                </div>
                
                {/* Last Accessed + Memory */}
                <div className="col-span-2 text-xs text-base-content/60">
                  <div>{tab.lastAccessed}</div>
                  <div className="text-base-content/50">{tab.memoryUsage}</div>
                </div>
                
                {/* Actions */}
                <div className="col-span-1">
                  <div className="dropdown dropdown-end">
                    <button tabIndex={0} className="btn btn-ghost btn-square btn-xs">
                      <EllipsisVerticalIcon className="h-3 w-3" />
                    </button>
                    <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-44">
                      <li><a>
                        {tab.status === 'active' ? <PauseIcon className="h-3 w-3" /> : <PlayIcon className="h-3 w-3" />}
                        {tab.status === 'active' ? 'Suspend' : 'Activate'}
                      </a></li>
                      <li><a>
                        <ArrowsRightLeftIcon className="h-3 w-3" />
                        Move to Workspace
                      </a></li>
                      <li><a>
                        <TagIcon className="h-3 w-3" />
                        Edit Tags
                      </a></li>
                      <li><a className="text-error">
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
                          <span className={`w-2 h-2 rounded-full ${mockWorkspaces.find(w => w.name === tab.workspace)?.color || 'bg-gray-500'}`}></span>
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
                        <li><a>
                          {tab.status === 'active' ? <PauseIcon className="h-3 w-3" /> : <PlayIcon className="h-3 w-3" />}
                          {tab.status === 'active' ? 'Suspend' : 'Activate'}
                        </a></li>
                        <li><a>
                          <ArrowsRightLeftIcon className="h-3 w-3" />
                          Move to Workspace
                        </a></li>
                        <li><a>
                          <TagIcon className="h-3 w-3" />
                          Edit Tags
                        </a></li>
                        <li><a className="text-error">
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
      </main>
    </div>
  );
}