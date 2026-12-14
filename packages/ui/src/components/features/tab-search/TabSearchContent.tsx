'use client';

import {
  ArrowsRightLeftIcon,
  Bars3Icon,
  ClockIcon,
  EllipsisVerticalIcon,
  FunnelIcon,
  ListBulletIcon,
  MagnifyingGlassIcon,
  PauseIcon,
  PlayIcon,
  Squares2X2Icon,
  StarIcon,
  TagIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { useState } from 'react';
import { useTagManager } from '../../../contexts/TagManagerContext';
import { useDomainEmoji } from '../../../hooks/useDomainEmoji';
import { Card } from '../../ui/card';

interface SearchTerm {
  id: string;
  text: string;
  isExclude: boolean;
}

type FilterMode = 'all' | 'active' | 'suspended' | 'pinned';
type ViewMode = 'detailed' | 'grid' | 'compact';

export function TabSearchContent() {
  const { tabs, workspaces, activateTab, closeTabs, suspendTab, pinTab } = useTagManager();
  const { getEmoji } = useDomainEmoji();

  const [searchQuery, setSearchQuery] = useState('');
  const [searchTerms, setSearchTerms] = useState<SearchTerm[]>([]);
  const [viewMode, setViewMode] = useState<ViewMode>('compact');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>('all');
  const [selectedTabs, setSelectedTabs] = useState<number[]>([]);
  const [sortBy, setSortBy] = useState<'name' | 'lastAccessed' | 'memory' | 'workspace'>(
    'lastAccessed'
  );

  const filteredTabs = tabs.filter((tab) => {
    const matchesCurrentSearch =
      !searchQuery ||
      tab.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tab.url.toLowerCase().includes(searchQuery.toLowerCase()) ||
      tab.tags.some((tag) => tag.toLowerCase().includes(searchQuery.toLowerCase()));

    const includeTerms = searchTerms.filter((term) => !term.isExclude);
    const matchesIncludeTerms =
      includeTerms.length === 0 ||
      includeTerms.every((term) => {
        const termLower = term.text.toLowerCase();
        return (
          tab.title.toLowerCase().includes(termLower) ||
          tab.url.toLowerCase().includes(termLower) ||
          tab.tags.some((tag) => tag.toLowerCase().includes(termLower))
        );
      });

    const excludeTerms = searchTerms.filter((term) => term.isExclude);
    const matchesExcludeTerms =
      excludeTerms.length === 0 ||
      !excludeTerms.some((term) => {
        const termLower = term.text.toLowerCase();
        return (
          tab.title.toLowerCase().includes(termLower) ||
          tab.url.toLowerCase().includes(termLower) ||
          tab.tags.some((tag) => tag.toLowerCase().includes(termLower))
        );
      });

    const matchesFilter =
      filterMode === 'all' ||
      (filterMode === 'active' && tab.status === 'active') ||
      (filterMode === 'suspended' && tab.status === 'suspended') ||
      (filterMode === 'pinned' && tab.status === 'pinned');

    // In real extension, tab might not have 'workspace' string directly, maybe workspaceId
    const matchesWorkspace = selectedWorkspace === 'all'; // || tab.workspace === selectedWorkspace;

    return (
      matchesCurrentSearch &&
      matchesIncludeTerms &&
      matchesExcludeTerms &&
      matchesFilter &&
      matchesWorkspace
    );
  });

  const sortedTabs = [...filteredTabs].sort((a, b) => {
    switch (sortBy) {
      case 'name':
        return a.title.localeCompare(b.title);
      case 'lastAccessed':
      default:
        return b.lastAccessed.localeCompare(a.lastAccessed);
    }
  });

  const toggleTabSelection = (tabId: number) => {
    setSelectedTabs((prev) =>
      prev.includes(tabId) ? prev.filter((id) => id !== tabId) : [...prev, tabId]
    );
  };

  const handleBulkAction = async (action: 'suspend' | 'activate' | 'close') => {
    switch (action) {
      case 'suspend':
        for (const id of selectedTabs) await suspendTab(id);
        break;
      case 'activate':
        if (selectedTabs.length > 0) await activateTab(selectedTabs[0]);
        break;
      case 'close':
        await closeTabs(selectedTabs);
        break;
    }
    setSelectedTabs([]);
  };

  const getTabStatusIcon = (tab: any) => {
    if (tab.status === 'pinned') return '📌';
    if (tab.status === 'active') return <PlayIcon className="w-3 h-3 text-success" />;
    return <PauseIcon className="w-3 h-3 text-base-content/50" />;
  };

  const handleSearchKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      const query = searchQuery.trim();
      const isExclude = query.startsWith('-');
      const text = isExclude ? query.slice(1) : query;

      if (!searchTerms.some((term) => term.text === text)) {
        const newTerm: SearchTerm = {
          id: Math.random().toString(36).substr(2, 9),
          text: text,
          isExclude: isExclude,
        };
        setSearchTerms((prev) => [...prev, newTerm]);
      }
      setSearchQuery('');
    }
  };

  return (
    <div className="flex flex-col h-full overflow-hidden p-4">
      {/* Search Bar */}
      <div className="mb-6">
        <div className="relative">
          <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-base-content/50" />
          <input
            type="text"
            placeholder="Search tabs across all workspaces... (use -term to exclude)"
            className={`input input-bordered w-full pl-10 ${
              searchQuery.startsWith('-') ? 'border-error' : ''
            }`}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyPress}
          />
        </div>

        {/* Search Terms */}
        {searchTerms.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
            {searchTerms.map((term) => (
              <div
                key={term.id}
                className={`badge gap-2 ${term.isExclude ? 'badge-error' : 'badge-primary'}`}
              >
                <button
                  onClick={() =>
                    setSearchTerms((prev) =>
                      prev.map((t) => (t.id === term.id ? { ...t, isExclude: !t.isExclude } : t))
                    )
                  }
                  className="btn btn-ghost btn-xs p-0 min-h-0 h-4 w-4"
                >
                  {term.isExclude ? '-' : '+'}
                </button>
                <span>{term.text}</span>
                <button
                  onClick={() => setSearchTerms((prev) => prev.filter((t) => t.id !== term.id))}
                  className="btn btn-ghost btn-xs p-0 min-h-0 h-4 w-4"
                >
                  ×
                </button>
              </div>
            ))}
            <button onClick={() => setSearchTerms([])} className="btn btn-ghost btn-xs">
              Clear All
            </button>
          </div>
        )}
      </div>

      {/* Filters and Controls */}
      <div className="flex flex-wrap items-center gap-4 mb-6">
        <div className="flex gap-1">
          {(['all', 'active', 'suspended', 'pinned'] as FilterMode[]).map((filter) => (
            <button
              key={filter}
              onClick={() => setFilterMode(filter)}
              className={`btn btn-sm ${filterMode === filter ? 'btn-primary' : 'btn-ghost'}`}
            >
              {filter === 'all' && 'All Tabs'}
              {filter === 'active' && 'Active'}
              {filter === 'suspended' && 'Suspended'}
              {filter === 'pinned' && 'Pinned'}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            className="select select-bordered select-sm"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as any)}
          >
            <option value="lastAccessed">Sort by Recent</option>
            <option value="name">Sort by Name</option>
          </select>

          <div className="flex items-center gap-1">
            <button
              onClick={() => setViewMode('detailed')}
              className={`btn btn-square btn-sm ${viewMode === 'detailed' ? 'btn-primary' : 'btn-ghost'}`}
            >
              <ListBulletIcon className="h-4 w-4" />
            </button>
            <button
              onClick={() => setViewMode('compact')}
              className={`btn btn-square btn-sm ${viewMode === 'compact' ? 'btn-primary' : 'btn-ghost'}`}
            >
              <Bars3Icon className="h-4 w-4" />
            </button>
            <button
              onClick={() => setViewMode('grid')}
              className={`btn btn-square btn-sm ${viewMode === 'grid' ? 'btn-primary' : 'btn-ghost'}`}
            >
              <Squares2X2Icon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Results */}
      <div className="flex-1 overflow-y-auto">
        {selectedTabs.length > 0 && (
          <div className="flex items-center gap-2 mb-4 bg-primary/5 p-2 rounded-lg border border-primary/20">
            <span className="text-sm font-medium">{selectedTabs.length} selected</span>
            <button className="btn btn-xs btn-outline" onClick={() => handleBulkAction('suspend')}>
              Suspend
            </button>
            <button className="btn btn-xs btn-error" onClick={() => handleBulkAction('close')}>
              Close
            </button>
          </div>
        )}

        <div
          className={viewMode === 'grid' ? 'grid grid-cols-1 sm:grid-cols-2 gap-4' : 'space-y-2'}
        >
          {sortedTabs.map((tab) => (
            <Card
              key={tab.id}
              className={`bg-base-200 hover:bg-base-300 transition-colors cursor-pointer w-full ${
                selectedTabs.includes(tab.id) ? 'ring-2 ring-primary' : ''
              }`}
              onClick={() => toggleTabSelection(tab.id)}
            >
              <div className="card-body p-3 flex-row items-center gap-3">
                <div className="text-2xl">{getEmoji(tab.url)}</div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-medium truncate text-sm">{tab.title}</h3>
                    {getTabStatusIcon(tab)}
                  </div>
                  <div className="text-xs opacity-50 truncate">{tab.url}</div>
                </div>
                <div className="flex gap-1">
                  {tab.tags.slice(0, 2).map((tag) => (
                    <span key={tag} className="badge badge-xs badge-outline">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </Card>
          ))}
        </div>

        {sortedTabs.length === 0 && (
          <div className="text-center py-12 opacity-50">
            <MagnifyingGlassIcon className="w-12 h-12 mx-auto mb-2" />
            <p>No tabs found matching your search</p>
          </div>
        )}
      </div>
    </div>
  );
}
