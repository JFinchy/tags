import React, { useState, useEffect, useCallback } from 'react';
import { 
  MagnifyingGlassIcon,
  PlusIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  PencilIcon,
  TrashIcon,
  SparklesIcon,
  ExclamationTriangleIcon,
  XMarkIcon
} from '@heroicons/react/24/outline';
import { ExtensionService, type ExtensionTab } from '@/services/extension-service';

interface Tag {
  id: string;
  name: string;
  color: string;
  description?: string;
  count: number;
  lastUsed: string;
}

interface ExtensionTagManagerContentProps {
  onTagAction?: (action: string, tagId: string) => void;
  onTabAction?: (action: string, tabId: number) => void;
  onBulkAction?: (action: string, tabIds: number[]) => void;
}

export function ExtensionTagManagerContent({ 
  onTagAction,
  onTabAction,
  onBulkAction 
}: ExtensionTagManagerContentProps) {
  const [tags, setTags] = useState<Tag[]>([]);
  const [tabs, setTabs] = useState<ExtensionTab[]>([]);
  const [activeTab, setActiveTab] = useState<ExtensionTab | null>(null);
  const [selectedTabs, setSelectedTabs] = useState<Set<number>>(new Set());
  const [expandedTags, setExpandedTags] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [newTagName, setNewTagName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showUntagged, setShowUntagged] = useState(true);

  // Load tags from service
  const loadTags = useCallback(async () => {
    try {
      const storedTags = await ExtensionService.getTags();
      setTags(storedTags);
    } catch (error) {
      console.error('Error loading tags:', error);
    }
  }, []);

  // Load tabs from service
  const loadTabs = useCallback(async () => {
    try {
      setIsLoading(true);
      const extensionTabs = await ExtensionService.getAllTabs();
      setTabs(extensionTabs);
      
      const current = extensionTabs.find(t => t.active);
      setActiveTab(current || null);
    } catch (error) {
      console.error('Error loading tabs:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadTags();
    loadTabs();
  }, [loadTags, loadTabs]);

  // Generate smart tag suggestions based on URL patterns
  const generateSmartSuggestions = (tab: ExtensionTab): string[] => {
    try {
      const suggestions: string[] = [];
      if (!tab.url) return [];
      
      const url = new URL(tab.url);
      const domain = url.hostname.toLowerCase();
      
      // Domain-based suggestions
      if (domain.includes('github.com')) {
        suggestions.push('Development', 'Code', 'Repository');
      } else if (domain.includes('figma.com')) {
        suggestions.push('Design', 'UI/UX', 'Prototype');
      } else if (domain.includes('youtube.com')) {
        suggestions.push('Learning', 'Video', 'Tutorial');
      } else if (domain.includes('notion.so')) {
        suggestions.push('Productivity', 'Notes', 'Planning');
      } else if (domain.includes('stackoverflow.com')) {
        suggestions.push('Development', 'Help', 'Problem Solving');
      } else if (domain.includes('medium.com')) {
        suggestions.push('Articles', 'Learning', 'Blog');
      } else if (domain.includes('docs.google.com')) {
        suggestions.push('Documents', 'Collaboration', 'Work');
      }

      // Title-based suggestions
      const title = (tab.title || '').toLowerCase();
      if (title.includes('react') || title.includes('vue') || title.includes('angular')) {
        suggestions.push('Frontend', 'JavaScript', 'Framework');
      }
      if (title.includes('api') || title.includes('backend')) {
        suggestions.push('API', 'Backend', 'Server');
      }
      if (title.includes('tutorial') || title.includes('guide')) {
        suggestions.push('Learning', 'Tutorial', 'Guide');
      }

      return [...new Set(suggestions)]; // Remove duplicates
    } catch (e) {
      return [];
    }
  };

  // Create a new tag
  const createTag = async (name: string, color?: string) => {
    try {
      const response = await ExtensionService.createTag(name, color);
      if (response.success) {
        await loadTags();
        onTagAction?.('create', response.data.id);
      }
    } catch (error) {
      console.error('Error creating tag:', error);
    }
  };

  // Add tag to tab
  const addTagToTab = async (tabId: number, tagName: string) => {
    try {
      await ExtensionService.addTagToTab(tabId, tagName);
      await loadTabs(); // Refresh tabs to show new tag
      await loadTags(); // Refresh tags to update counts
    } catch (error) {
      console.error('Error adding tag to tab:', error);
    }
  };

  // Remove tag from tab
  const removeTagFromTab = async (tabId: number, tagName: string) => {
    try {
      await ExtensionService.removeTagFromTab(tabId, tagName);
      await loadTabs();
      await loadTags();
    } catch (error) {
      console.error('Error removing tag from tab:', error);
    }
  };

  // Handle tab actions
  const handleTabAction = async (action: string, tabId: number) => {
    try {
      switch (action) {
        case 'open':
          await ExtensionService.activateTab(tabId);
          break;
        case 'close':
          await ExtensionService.closeTabs([tabId]);
          await loadTabs();
          break;
      }
      onTabAction?.(action, tabId);
    } catch (error) {
      console.error(`Error performing ${action} on tab ${tabId}:`, error);
    }
  };

  // Handle bulk tag assignment
  const handleBulkTagAssignment = async (tagName: string) => {
    const tabIds = Array.from(selectedTabs);
    for (const tabId of tabIds) {
      await addTagToTab(tabId, tagName);
    }
    setSelectedTabs(new Set());
    onBulkAction?.('tag', tabIds);
  };

  // Toggle tag expansion
  const toggleTagExpansion = (tagId: string) => {
    const newExpanded = new Set(expandedTags);
    if (newExpanded.has(tagId)) {
      newExpanded.delete(tagId);
    } else {
      newExpanded.add(tagId);
    }
    setExpandedTags(newExpanded);
  };

  // Get tabs for a specific tag
  const getTabsForTag = (tagName: string) => {
    return tabs.filter(tab => tab.tags.includes(tagName));
  };

  // Get untagged tabs
  const getUntaggedTabs = () => {
    return tabs.filter(tab => tab.tags.length === 0);
  };

  // Filter tags based on search
  const filteredTags = tags.filter(tag => 
    tag.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="flex flex-col h-full">
      {/* Active Tab Quick Edit */}
      {activeTab && (
        <div className="p-4 bg-base-200 border-b border-base-300">
          <h3 className="text-sm font-semibold text-base-content/70 mb-2">Active Tab</h3>
          <div className="flex items-start gap-3 bg-base-100 p-3 rounded-lg border border-base-300">
            {activeTab.favIconUrl && <img src={activeTab.favIconUrl} alt="" className="w-5 h-5 mt-1" />}
            <div className="flex-1 min-w-0">
              <div className="font-medium truncate">{activeTab.title}</div>
              <div className="text-xs text-base-content/60 truncate mb-2">{activeTab.url}</div>
              
              <div className="flex flex-wrap gap-2">
                {activeTab.tags.map(tagName => (
                  <span key={tagName} className="badge badge-primary gap-1">
                    {tagName}
                    <button 
                      onClick={() => removeTagFromTab(activeTab.id, tagName)}
                      className="hover:text-base-content"
                    >
                      <XMarkIcon className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                
                <div className="dropdown">
                  <button tabIndex={0} className="badge badge-ghost border-dashed gap-1 cursor-pointer hover:bg-base-200">
                    <PlusIcon className="w-3 h-3" /> Add Tag
                  </button>
                  <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-52 max-h-60 overflow-y-auto">
                    {tags.filter(t => !activeTab.tags.includes(t.name)).map(tag => (
                      <li key={tag.id}>
                        <a onClick={() => addTagToTab(activeTab.id, tag.name)}>
                          <div className="w-2 h-2 rounded-full" style={{ backgroundColor: tag.color }} />
                          {tag.name}
                        </a>
                      </li>
                    ))}
                    {tags.length === 0 && <li className="text-xs opacity-50 p-2">No tags available</li>}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Controls */}
      <div className="p-4 border-b border-base-300">
        {/* Search */}
        <div className="relative mb-3">
          <MagnifyingGlassIcon className="w-4 h-4 absolute left-3 top-1/2 transform -translate-y-1/2 text-base-content/50" />
          <input
            type="text"
            placeholder="Search tags..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="input input-bordered w-full pl-10"
          />
        </div>

        {/* New Tag */}
        <div className="flex gap-2 mb-3">
          <input
            type="text"
            placeholder="Create new tag..."
            value={newTagName}
            onChange={(e) => setNewTagName(e.target.value)}
            onKeyPress={(e) => {
              if (e.key === 'Enter' && newTagName.trim()) {
                createTag(newTagName);
                setNewTagName('');
              }
            }}
            className="input input-bordered flex-1"
          />
          <button
            onClick={() => {
              if (newTagName.trim()) {
                createTag(newTagName);
                setNewTagName('');
              }
            }}
            className="btn btn-primary"
          >
            <PlusIcon className="w-4 h-4" />
            Create
          </button>
        </div>

        {/* Bulk Actions */}
        {selectedTabs.size > 0 && (
          <div className="flex gap-2 items-center p-2 bg-base-200 rounded">
            <span className="text-sm font-medium">
              {selectedTabs.size} tabs selected
            </span>
            <select
              onChange={(e) => {
                if (e.target.value) {
                  handleBulkTagAssignment(e.target.value);
                  e.target.value = '';
                }
              }}
              className="select select-bordered select-sm"
            >
              <option value="">Assign tag to selected...</option>
              {tags.map(tag => (
                <option key={tag.id} value={tag.name}>{tag.name}</option>
              ))}
            </select>
            <button
              onClick={() => setSelectedTabs(new Set())}
              className="btn btn-ghost btn-sm"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4">
        {isLoading ? (
          <div className="flex items-center justify-center h-32">
            <span className="loading loading-spinner loading-md"></span>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Untagged Section */}
            {showUntagged && getUntaggedTabs().length > 0 && (
              <div className="card bg-warning/10 border border-warning/30">
                <div className="card-body p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-warning flex items-center gap-2">
                      <ExclamationTriangleIcon className="w-5 h-5" />
                      Untagged Tabs ({getUntaggedTabs().length})
                    </h3>
                    <button
                      onClick={() => setShowUntagged(!showUntagged)}
                      className="btn btn-ghost btn-xs"
                    >
                      {showUntagged ? <ChevronUpIcon className="w-4 h-4" /> : <ChevronDownIcon className="w-4 h-4" />}
                    </button>
                  </div>
                  
                  <div className="space-y-2 mt-3">
                    {getUntaggedTabs().map(tab => (
                      <div key={tab.id} className="flex items-center gap-3 p-2 bg-base-100 rounded">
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
                        {tab.favIconUrl && <img src={tab.favIconUrl} alt="" className="w-4 h-4" />}
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm truncate">{tab.title}</div>
                          <div className="text-xs text-base-content/60 truncate">{tab.url}</div>
                        </div>
                        
                        {/* Smart suggestions */}
                        <div className="flex gap-1">
                          {generateSmartSuggestions(tab).slice(0, 3).map(suggestion => (
                            <button
                              key={suggestion}
                              onClick={() => addTagToTab(tab.id, suggestion)}
                              className="badge badge-outline badge-sm hover:badge-primary cursor-pointer"
                              title={`Add "${suggestion}" tag`}
                            >
                              <SparklesIcon className="w-2 h-2 mr-1" />
                              {suggestion}
                            </button>
                          ))}
                        </div>
                        
                        <button
                          onClick={() => handleTabAction('open', tab.id)}
                          className="btn btn-ghost btn-xs"
                        >
                          Open
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Tags */}
            {filteredTags.map(tag => {
              const tagTabs = getTabsForTag(tag.name);
              const isExpanded = expandedTags.has(tag.id);
              
              return (
                <div key={tag.id} className="card bg-base-200">
                  <div className="card-body p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <button
                          onClick={() => toggleTagExpansion(tag.id)}
                          className="btn btn-ghost btn-sm btn-circle"
                        >
                          {isExpanded ? 
                            <ChevronUpIcon className="w-4 h-4" /> : 
                            <ChevronDownIcon className="w-4 h-4" />
                          }
                        </button>
                        
                        <div
                          className="w-4 h-4 rounded-full"
                          style={{ backgroundColor: tag.color }}
                        />
                        
                        <div>
                          <h3 className="font-semibold">{tag.name}</h3>
                          <p className="text-xs text-base-content/60">
                            {tagTabs.length} tabs
                          </p>
                        </div>
                      </div>
                      
                      <div className="flex gap-1">
                        <button className="btn btn-ghost btn-xs">
                          <PencilIcon className="w-3 h-3" />
                        </button>
                        <button className="btn btn-ghost btn-xs text-error">
                          <TrashIcon className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    
                    {isExpanded && (
                      <div className="mt-4 space-y-2">
                        {tagTabs.map(tab => (
                          <div key={tab.id} className="flex items-center gap-3 p-2 bg-base-100 rounded">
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
                            {tab.favIconUrl && <img src={tab.favIconUrl} alt="" className="w-4 h-4" />}
                            <div className="flex-1 min-w-0">
                              <div className="font-medium text-sm truncate">{tab.title}</div>
                              <div className="text-xs text-base-content/60 truncate">{tab.url}</div>
                              <div className="flex gap-1 mt-1">
                                {tab.tags.filter(t => t !== tag.name).map(tagName => (
                                  <span key={tagName} className="badge badge-xs badge-ghost">
                                    {tagName}
                                  </span>
                                ))}
                              </div>
                            </div>
                            <button
                              onClick={() => handleTabAction('open', tab.id)}
                              className="btn btn-ghost btn-xs"
                            >
                              Open
                            </button>
                            <button
                              onClick={() => removeTagFromTab(tab.id, tag.name)}
                              className="btn btn-ghost btn-xs text-error"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                        
                        {tagTabs.length === 0 && (
                          <div className="text-center py-4 text-base-content/60">
                            No tabs with this tag
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            
            {filteredTags.length === 0 && !isLoading && (
              <div className="text-center py-8 text-base-content/60">
                {searchQuery ? 'No tags match your search.' : 'No tags created yet.'}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="p-4 border-t border-base-300">
        <div className="flex justify-between items-center text-sm text-base-content/70">
          <span>{filteredTags.length} tags • {tabs.length} total tabs</span>
          <button onClick={() => { loadTags(); loadTabs(); }} className="btn btn-ghost btn-xs">
            Refresh
          </button>
        </div>
      </div>
    </div>
  );
}