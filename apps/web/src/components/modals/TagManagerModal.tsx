'use client';

import { useState } from 'react';
import { 
  XMarkIcon,
  PlusIcon,
  TagIcon,
  MagnifyingGlassIcon,
  FunnelIcon,
  EllipsisVerticalIcon,
  PencilIcon,
  TrashIcon,
  DocumentDuplicateIcon,
  HashtagIcon,
  UserGroupIcon,
  BriefcaseIcon,
  PlayIcon,
  PauseIcon,
  SparklesIcon,
  EyeIcon,
  ArrowsRightLeftIcon,
  ChevronDownIcon,
  ChevronRightIcon
} from '@heroicons/react/24/outline';

interface Tag {
  id: string;
  name: string;
  color: string;
  description?: string;
  tabCount: number;
  category: 'work' | 'personal' | 'development' | 'entertainment' | 'research';
  isActive: boolean;
  lastUsed: string;
}

interface TaggedTab {
  id: string;
  name: string;
  url: string;
  icon: string;
  tags: string[];
  workspace: string;
  status: 'active' | 'suspended';
}

interface TagManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  tags?: Tag[];
  tabs?: TaggedTab[];
  onTagAction?: (action: string, tagId: string) => void;
  onTabAction?: (action: string, tabId: string) => void;
  onBulkAction?: (action: string, tabIds: string[]) => void;
}

const mockTags: Tag[] = [
  {
    id: '1',
    name: 'Development',
    color: 'bg-blue-500',
    description: 'Development and coding related tabs',
    tabCount: 12,
    category: 'development',
    isActive: true,
    lastUsed: '2 hours ago'
  },
  {
    id: '2',
    name: 'Design',
    color: 'bg-purple-500',
    description: 'UI/UX design and creative tools',
    tabCount: 8,
    category: 'work',
    isActive: true,
    lastUsed: '1 hour ago'
  },
  {
    id: '3',
    name: 'Research',
    color: 'bg-green-500',
    description: 'Research articles and documentation',
    tabCount: 15,
    category: 'research',
    isActive: false,
    lastUsed: '1 day ago'
  },
  {
    id: '4',
    name: 'Social Media',
    color: 'bg-pink-500',
    description: 'Social platforms and communication',
    tabCount: 6,
    category: 'personal',
    isActive: true,
    lastUsed: '30 min ago'
  }
];

const mockTaggedTabs: TaggedTab[] = [
  {
    id: '1',
    name: 'GitHub Repository - Project Issues',
    url: 'github.com/user/project/issues',
    icon: '🐙',
    tags: ['Development', 'Work'],
    workspace: 'Work',
    status: 'active'
  },
  {
    id: '2',
    name: 'Figma Design System',
    url: 'figma.com/design/system',
    icon: '🎨',
    tags: ['Design', 'Work'],
    workspace: 'Work',
    status: 'active'
  },
  {
    id: '3',
    name: 'React Documentation',
    url: 'react.dev/docs',
    icon: '⚛️',
    tags: ['Development', 'Research'],
    workspace: 'Learning',
    status: 'suspended'
  },
  {
    id: '4',
    name: 'Twitter',
    url: 'twitter.com',
    icon: '🐦',
    tags: ['Social Media'],
    workspace: 'Personal',
    status: 'active'
  }
];

type ViewMode = 'unified' | 'relationships';
type FilterCategory = 'all' | 'work' | 'personal' | 'development' | 'entertainment' | 'research';

export default function TagManagerModal({ 
  isOpen, 
  onClose, 
  tags = mockTags,
  tabs = mockTaggedTabs,
  onTagAction,
  onTabAction,
  onBulkAction 
}: TagManagerModalProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('unified');
  const [expandedTags, setExpandedTags] = useState<string[]>(['Development', 'Design']);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState<FilterCategory>('all');
  const [showCreateTag, setShowCreateTag] = useState(false);
  const [selectedTabs, setSelectedTabs] = useState<string[]>([]);
  const [hoveredTab, setHoveredTab] = useState<string | null>(null);
  const [draggedTab, setDraggedTab] = useState<string | null>(null);
  const [showSmartSuggestions, setShowSmartSuggestions] = useState(false);

  const [newTag, setNewTag] = useState({
    name: '',
    color: 'bg-blue-500',
    description: '',
    category: 'work' as const
  });

  const filteredTags = tags.filter(tag => {
    const matchesSearch = tag.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                         tag.description?.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = filterCategory === 'all' || tag.category === filterCategory;
    return matchesSearch && matchesCategory;
  });

  const toggleTabSelection = (tabId: string) => {
    setSelectedTabs(prev => 
      prev.includes(tabId) 
        ? prev.filter(id => id !== tabId)
        : [...prev, tabId]
    );
  };

  const toggleTagExpansion = (tagName: string) => {
    setExpandedTags(prev => 
      prev.includes(tagName)
        ? prev.filter(name => name !== tagName)
        : [...prev, tagName]
    );
  };

  const getTabsForTag = (tagName: string) => {
    return tabs.filter(tab => tab.tags.includes(tagName));
  };

  const getUntaggedTabs = () => {
    return tabs.filter(tab => tab.tags.length === 0);
  };

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case 'work': return <BriefcaseIcon className="w-4 h-4" />;
      case 'personal': return <UserGroupIcon className="w-4 h-4" />;
      case 'development': return '💻';
      case 'research': return '🔬';
      case 'entertainment': return '🎬';
      default: return <HashtagIcon className="w-4 h-4" />;
    }
  };

  const handleCreateTag = () => {
    console.log('Creating tag:', newTag);
    setShowCreateTag(false);
    setNewTag({
      name: '',
      color: 'bg-blue-500',
      description: '',
      category: 'work'
    });
  };

  const handleDragStart = (tabId: string) => {
    setDraggedTab(tabId);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDropOnTag = (tagName: string) => {
    if (draggedTab) {
      console.log(`Adding tag "${tagName}" to tab "${draggedTab}"`);
      setDraggedTab(null);
    }
  };

  const bulkAddTag = (tagName: string) => {
    if (onBulkAction) {
      onBulkAction('addTag', selectedTabs);
    } else {
      console.log(`Adding tag "${tagName}" to ${selectedTabs.length} selected tabs`);
    }
    setSelectedTabs([]);
  };

  const handleTagAction = (action: string, tagId: string) => {
    if (onTagAction) {
      onTagAction(action, tagId);
    } else {
      console.log(`${action} tag:`, tagId);
    }
  };

  const handleTabAction = (action: string, tabId: string) => {
    if (onTabAction) {
      onTabAction(action, tabId);
    } else {
      console.log(`${action} tab:`, tabId);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal modal-open">
      <div className="modal-box max-w-6xl max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold">Tag Manager</h1>
            <div className="text-sm text-base-content/70">
              {tags.length} tags • {tabs.length} tabs
            </div>
          </div>
          
          <div className="flex items-center gap-2">
            <div className="flex gap-1">
              <button 
                onClick={() => setViewMode('unified')}
                className={`btn btn-sm ${viewMode === 'unified' ? 'btn-primary' : 'btn-outline'}`}
                title="Unified View"
              >
                <EyeIcon className="h-4 w-4" />
              </button>
              <button 
                onClick={() => setViewMode('relationships')}
                className={`btn btn-sm ${viewMode === 'relationships' ? 'btn-primary' : 'btn-outline'}`}
                title="Relationship View"
              >
                <ArrowsRightLeftIcon className="h-4 w-4" />
              </button>
            </div>
            
            <button 
              onClick={() => setShowSmartSuggestions(!showSmartSuggestions)}
              className={`btn btn-sm ${showSmartSuggestions ? 'btn-secondary' : 'btn-outline'} gap-2`}
            >
              <SparklesIcon className="h-4 w-4" />
              Smart Tags
            </button>
            
            <button 
              onClick={() => setShowCreateTag(true)}
              className="btn btn-primary btn-sm gap-2"
            >
              <PlusIcon className="h-4 w-4" />
              New Tag
            </button>
            
            <button 
              onClick={onClose}
              className="btn btn-ghost btn-square btn-sm"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search and Bulk Actions */}
        <div className="flex items-center gap-4 mb-6">
          <div className="relative flex-1 max-w-md">
            <MagnifyingGlassIcon className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-base-content/50" />
            <input
              type="text"
              placeholder="Search tags and tabs..."
              className="input input-bordered w-full pl-10"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          
          {selectedTabs.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-base-content/70">
                {selectedTabs.length} tab{selectedTabs.length !== 1 ? 's' : ''} selected
              </span>
              
              <div className="dropdown dropdown-end">
                <button tabIndex={0} className="btn btn-primary btn-sm gap-2">
                  <TagIcon className="h-4 w-4" />
                  Bulk Tag
                </button>
                <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-52">
                  {filteredTags.map(tag => (
                    <li key={tag.id}>
                      <a onClick={() => bulkAddTag(tag.name)}>
                        <div className={`w-3 h-3 rounded-full ${tag.color}`}></div>
                        {tag.name}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
              
              <button 
                onClick={() => setSelectedTabs([])}
                className="btn btn-ghost btn-sm"
              >
                Clear
              </button>
            </div>
          )}

          <div className="dropdown dropdown-end">
            <button tabIndex={0} className="btn btn-outline btn-sm gap-2">
              <FunnelIcon className="h-4 w-4" />
              Filter
            </button>
            <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-52">
              <li><a onClick={() => setFilterCategory('all')}>
                <HashtagIcon className="h-4 w-4" />
                All Categories
              </a></li>
              <li><a onClick={() => setFilterCategory('work')}>
                <BriefcaseIcon className="h-4 w-4" />
                Work
              </a></li>
              <li><a onClick={() => setFilterCategory('personal')}>
                <UserGroupIcon className="h-4 w-4" />
                Personal
              </a></li>
              <li><a onClick={() => setFilterCategory('development')}>
                💻 Development
              </a></li>
              <li><a onClick={() => setFilterCategory('research')}>
                🔬 Research
              </a></li>
            </ul>
          </div>
        </div>

        {/* Content */}
        <div className="max-h-[calc(90vh-300px)] overflow-y-auto">
          {viewMode === 'unified' ? (
            <div className="space-y-6">
              {/* Smart Suggestions */}
              {showSmartSuggestions && (
                <div className="card bg-gradient-to-r from-purple-50 to-blue-50 border border-purple-200 dark:from-purple-900/20 dark:to-blue-900/20 dark:border-purple-700">
                  <div className="card-body p-4">
                    <div className="flex items-center gap-2 mb-3">
                      <SparklesIcon className="h-5 w-5 text-purple-600" />
                      <h3 className="font-semibold text-purple-800 dark:text-purple-200">Smart Tag Suggestions</h3>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <div className="text-sm text-purple-700 dark:text-purple-300 mb-2">Suggested tags for untagged tabs:</div>
                        <div className="flex flex-wrap gap-2">
                          {['Code', 'Q&A', 'Tutorial', 'UI/UX'].map(suggestion => (
                            <button key={suggestion} className="badge badge-purple hover:badge-purple-focus cursor-pointer">
                              + {suggestion}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <div className="text-sm text-purple-700 dark:text-purple-300 mb-2">Auto-tag patterns detected:</div>
                        <div className="text-xs text-purple-600 dark:text-purple-400">
                          • github.com → Development <br/>
                          • stackoverflow.com → Q&A <br/>
                          • figma.com → Design
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Tags with Expandable Tab Lists */}
              {filteredTags.map((tag) => {
                const tagTabs = getTabsForTag(tag.name);
                const isExpanded = expandedTags.includes(tag.name);
                
                return (
                  <div 
                    key={tag.id} 
                    className={`card bg-base-200 shadow-sm transition-all ${draggedTab ? 'hover:ring-2 hover:ring-primary' : ''}`}
                    onDragOver={handleDragOver}
                    onDrop={() => handleDropOnTag(tag.name)}
                  >
                    <div className="card-body p-4">
                      {/* Tag Header */}
                      <div className="flex items-center justify-between mb-2">
                        <button 
                          onClick={() => toggleTagExpansion(tag.name)}
                          className="flex items-center gap-3 flex-1 text-left hover:bg-base-300 p-2 rounded-lg transition-colors"
                        >
                          {isExpanded ? 
                            <ChevronDownIcon className="h-4 w-4 text-base-content/70" /> : 
                            <ChevronRightIcon className="h-4 w-4 text-base-content/70" />
                          }
                          <div className={`w-4 h-4 rounded-full ${tag.color}`}></div>
                          <div>
                            <h3 className="font-semibold text-lg">{tag.name}</h3>
                            <div className="flex items-center gap-2 text-sm text-base-content/70">
                              {getCategoryIcon(tag.category)}
                              <span>{tag.category}</span>
                              <span>•</span>
                              <span>{tagTabs.length} tab{tagTabs.length !== 1 ? 's' : ''}</span>
                              <span>•</span>
                              <span>{tag.lastUsed}</span>
                            </div>
                          </div>
                        </button>
                        
                        <div className="flex items-center gap-2">
                          <div className="badge badge-primary badge-sm">
                            {tagTabs.filter(t => t.status === 'active').length} active
                          </div>
                          {tagTabs.filter(t => t.status === 'suspended').length > 0 && (
                            <div className="badge badge-outline badge-sm">
                              {tagTabs.filter(t => t.status === 'suspended').length} suspended
                            </div>
                          )}
                          
                          <div className="dropdown dropdown-end">
                            <button tabIndex={0} className="btn btn-ghost btn-square btn-xs">
                              <EllipsisVerticalIcon className="h-4 w-4" />
                            </button>
                            <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-48">
                              <li><a onClick={() => handleTagAction('activateAll', tag.id)}>
                                <PlayIcon className="h-3 w-3" />
                                Activate All Tabs
                              </a></li>
                              <li><a onClick={() => handleTagAction('suspendAll', tag.id)}>
                                <PauseIcon className="h-3 w-3" />
                                Suspend All Tabs
                              </a></li>
                              <li><a onClick={() => handleTagAction('edit', tag.id)}>
                                <PencilIcon className="h-3 w-3" />
                                Edit Tag
                              </a></li>
                              <li><a onClick={() => handleTagAction('delete', tag.id)} className="text-error">
                                <TrashIcon className="h-3 w-3" />
                                Delete Tag
                              </a></li>
                            </ul>
                          </div>
                        </div>
                      </div>

                      {tag.description && (
                        <p className="text-sm text-base-content/70 mb-3 pl-9">{tag.description}</p>
                      )}

                      {/* Expandable Tab List */}
                      {isExpanded && (
                        <div className="ml-9 space-y-2 border-l-2 border-base-300 pl-4">
                          {tagTabs.length === 0 ? (
                            <div className="text-sm text-base-content/50 italic p-4 text-center border-2 border-dashed border-base-300 rounded-lg">
                              No tabs with this tag yet. Drag tabs here or use bulk actions.
                            </div>
                          ) : (
                            tagTabs.map((tab) => (
                              <div 
                                key={tab.id}
                                className={`flex items-center gap-3 p-3 rounded-lg bg-base-100 hover:bg-base-300 transition-colors cursor-pointer ${
                                  selectedTabs.includes(tab.id) ? 'ring-2 ring-primary' : ''
                                }`}
                                draggable
                                onDragStart={() => handleDragStart(tab.id)}
                                onMouseEnter={() => setHoveredTab(tab.id)}
                                onMouseLeave={() => setHoveredTab(null)}
                              >
                                <input 
                                  type="checkbox" 
                                  className="checkbox checkbox-sm"
                                  checked={selectedTabs.includes(tab.id)}
                                  onChange={() => toggleTabSelection(tab.id)}
                                />
                                
                                <div className="text-lg">{tab.icon}</div>
                                
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2">
                                    <h4 className="font-medium text-sm truncate">{tab.name}</h4>
                                    {tab.status === 'active' ? 
                                      <PlayIcon className="w-3 h-3 text-success" /> : 
                                      <PauseIcon className="w-3 h-3 text-base-content/50" />
                                    }
                                  </div>
                                  <div className="text-xs text-base-content/70 truncate">{tab.url}</div>
                                  <div className="flex items-center gap-2 mt-1">
                                    <span className="text-xs text-base-content/50">{tab.workspace}</span>
                                    {tab.tags.filter(t => t !== tag.name).map((otherTag) => (
                                      <span key={otherTag} className="badge badge-xs badge-outline">
                                        {otherTag}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                                
                                {hoveredTab === tab.id && (
                                  <div className="flex gap-1">
                                    <button 
                                      onClick={() => handleTabAction('open', tab.id)}
                                      className="btn btn-ghost btn-square btn-xs" 
                                      title="Open tab"
                                    >
                                      <EyeIcon className="h-3 w-3" />
                                    </button>
                                    <button 
                                      onClick={() => handleTabAction('removeTag', tab.id)}
                                      className="btn btn-ghost btn-square btn-xs" 
                                      title="Remove from tag"
                                    >
                                      <XMarkIcon className="h-3 w-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Untagged Tabs */}
              {getUntaggedTabs().length > 0 && (
                <div className="card bg-warning/10 border border-warning/30">
                  <div className="card-body p-4">
                    <div className="flex items-center gap-3 mb-4">
                      <HashtagIcon className="h-5 w-5 text-warning" />
                      <h3 className="font-semibold text-warning">Untagged Tabs</h3>
                      <span className="badge badge-warning badge-sm">{getUntaggedTabs().length} tabs</span>
                    </div>
                    <div className="text-sm text-warning/80 mb-3">
                      These tabs don't have any tags yet. Consider adding tags to organize them better.
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {getUntaggedTabs().map((tab) => (
                        <div key={tab.id} className="flex items-center gap-3 p-2 rounded bg-base-100">
                          <div className="text-lg">{tab.icon}</div>
                          <div className="flex-1 min-w-0">
                            <div className="font-medium text-sm truncate">{tab.name}</div>
                            <div className="text-xs text-base-content/70 truncate">{tab.url}</div>
                          </div>
                          <button 
                            onClick={() => handleTabAction('tag', tab.id)}
                            className="btn btn-primary btn-xs"
                          >
                            <TagIcon className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="card bg-base-200 p-8 text-center">
              <h3 className="text-lg font-semibold mb-2">Relationship View</h3>
              <p className="text-base-content/70">Visual relationship mapping between tags and tabs coming soon...</p>
            </div>
          )}
        </div>

        {/* Create Tag Modal */}
        {showCreateTag && (
          <div className="modal modal-open">
            <div className="modal-box">
              <div className="flex justify-between items-center mb-6">
                <h3 className="font-bold text-lg">Create New Tag</h3>
                <button 
                  className="btn btn-sm btn-circle btn-ghost" 
                  onClick={() => setShowCreateTag(false)}
                >
                  ✕
                </button>
              </div>
              
              <div className="space-y-4">
                <div>
                  <label className="label">
                    <span className="label-text font-medium">Tag Name</span>
                  </label>
                  <input 
                    type="text" 
                    className="input input-bordered w-full"
                    placeholder="Enter tag name..."
                    value={newTag.name}
                    onChange={(e) => setNewTag(prev => ({ ...prev, name: e.target.value }))}
                  />
                </div>
                
                <div>
                  <label className="label">
                    <span className="label-text font-medium">Description</span>
                  </label>
                  <textarea 
                    className="textarea textarea-bordered w-full" 
                    placeholder="Optional description..."
                    rows={3}
                    value={newTag.description}
                    onChange={(e) => setNewTag(prev => ({ ...prev, description: e.target.value }))}
                  />
                </div>
                
                <div>
                  <label className="label">
                    <span className="label-text font-medium">Category</span>
                  </label>
                  <select 
                    className="select select-bordered w-full"
                    value={newTag.category}
                    onChange={(e) => setNewTag(prev => ({ ...prev, category: e.target.value as any }))}
                  >
                    <option value="work">Work</option>
                    <option value="personal">Personal</option>
                    <option value="development">Development</option>
                    <option value="research">Research</option>
                    <option value="entertainment">Entertainment</option>
                  </select>
                </div>
                
                <div>
                  <label className="label">
                    <span className="label-text font-medium">Color</span>
                  </label>
                  <div className="flex gap-2">
                    {['bg-blue-500', 'bg-purple-500', 'bg-green-500', 'bg-pink-500', 'bg-orange-500', 'bg-red-500'].map((color) => (
                      <button
                        key={color}
                        className={`w-8 h-8 rounded-full ${color} ${newTag.color === color ? 'ring-2 ring-offset-2 ring-base-content' : ''}`}
                        onClick={() => setNewTag(prev => ({ ...prev, color }))}
                      />
                    ))}
                  </div>
                </div>
              </div>
              
              <div className="modal-action">
                <button 
                  className="btn btn-primary" 
                  onClick={handleCreateTag}
                  disabled={!newTag.name.trim()}
                >
                  Create Tag
                </button>
                <button 
                  className="btn" 
                  onClick={() => setShowCreateTag(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}