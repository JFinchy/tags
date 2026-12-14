'use client';

import {
  ArrowsRightLeftIcon,
  BriefcaseIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DocumentDuplicateIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  FunnelIcon,
  HashtagIcon,
  MagnifyingGlassIcon,
  PauseIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SparklesIcon,
  TagIcon,
  TrashIcon,
  UserGroupIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { useState } from 'react';
import { useTagManager } from '../../../contexts/TagManagerContext';
import { useDomainEmoji } from '../../../hooks/useDomainEmoji';
import { Card } from '../../ui/card';

export function TagManagerContent() {
  const { tabs, tags, addTagToTab, removeTagFromTab, createTag, activateTab, suspendTab } =
    useTagManager();
  const { getEmoji } = useDomainEmoji();

  const [expandedTags, setExpandedTags] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateTag, setShowCreateTag] = useState(false);
  const [selectedTabs, setSelectedTabs] = useState<number[]>([]);
  const [showSmartSuggestions, setShowSmartSuggestions] = useState(false);

  const [newTag, setNewTag] = useState({
    name: '',
    color: 'bg-blue-500',
    description: '',
    category: 'work' as const,
  });

  const filteredTags = tags.filter((tag) => {
    return tag.name.toLowerCase().includes(searchQuery.toLowerCase());
  });

  const toggleTabSelection = (tabId: number) => {
    setSelectedTabs((prev) =>
      prev.includes(tabId) ? prev.filter((id) => id !== tabId) : [...prev, tabId]
    );
  };

  const toggleTagExpansion = (tagName: string) => {
    setExpandedTags((prev) =>
      prev.includes(tagName) ? prev.filter((name) => name !== tagName) : [...prev, tagName]
    );
  };

  const getTabsForTag = (tagName: string) => {
    return tabs.filter((tab) => tab.tags.includes(tagName));
  };

  const handleCreateTag = async () => {
    if (!newTag.name.trim()) return;
    await createTag(newTag.name, newTag.color);
    setShowCreateTag(false);
    setNewTag({ name: '', color: 'bg-blue-500', description: '', category: 'work' });
  };

  return (
    <div className="flex flex-col h-full overflow-hidden p-4">
      {/* Header Actions */}
      <div className="flex items-center justify-between mb-6">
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

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowSmartSuggestions(!showSmartSuggestions)}
            className={`btn btn-sm ${showSmartSuggestions ? 'btn-secondary' : 'btn-outline'} gap-2`}
          >
            <SparklesIcon className="h-4 w-4" />
            Smart Tags
          </button>
          <button onClick={() => setShowCreateTag(true)} className="btn btn-primary btn-sm gap-2">
            <PlusIcon className="h-4 w-4" />
            New Tag
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto space-y-4">
        {showSmartSuggestions && (
          <div className="alert alert-info shadow-sm">
            <SparklesIcon className="h-5 w-5" />
            <div>
              <h3 className="font-bold">Smart Suggestions</h3>
              <div className="text-xs">
                Based on your activity, we suggest tagging 'github.com' tabs as 'Development'.
              </div>
            </div>
          </div>
        )}

        {filteredTags.map((tag) => {
          const tagTabs = getTabsForTag(tag.name);
          const isExpanded = expandedTags.includes(tag.name);

          return (
            <Card key={tag.id} className="bg-base-200 shadow-sm w-full">
              <div className="card-body p-3">
                <div className="flex items-center justify-between">
                  <button
                    onClick={() => toggleTagExpansion(tag.name)}
                    className="flex items-center gap-3 flex-1 text-left hover:bg-base-300 p-2 rounded-lg transition-colors"
                  >
                    {isExpanded ? (
                      <ChevronDownIcon className="h-4 w-4" />
                    ) : (
                      <ChevronRightIcon className="h-4 w-4" />
                    )}
                    <div className={`w-3 h-3 rounded-full ${tag.color || 'bg-primary'}`}></div>
                    <span className="font-bold">{tag.name}</span>
                    <span className="badge badge-sm badge-outline">{tagTabs.length} tabs</span>
                  </button>
                </div>

                {isExpanded && (
                  <div className="mt-2 ml-8 space-y-1">
                    {tagTabs.map((tab) => (
                      <div
                        key={tab.id}
                        className="flex items-center gap-3 p-2 bg-base-100 rounded-lg text-sm"
                      >
                        <div className="text-lg">{getEmoji(tab.url)}</div>
                        <div className="flex-1 truncate">{tab.title}</div>
                        <button
                          className="btn btn-ghost btn-xs text-error"
                          onClick={() => removeTagFromTab(tab.id, tag.name)}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                    {tagTabs.length === 0 && (
                      <div className="text-xs opacity-50 p-2">No tabs with this tag</div>
                    )}
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {/* Create Tag Modal */}
      {showCreateTag && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100]">
          <div className="bg-base-100 p-6 rounded-xl shadow-2xl w-80">
            <h3 className="text-lg font-bold mb-4">Create Tag</h3>
            <input
              type="text"
              className="input input-bordered w-full mb-4"
              placeholder="Tag name..."
              value={newTag.name}
              onChange={(e) => setNewTag((prev) => ({ ...prev, name: e.target.value }))}
              autoFocus
            />
            <div className="flex gap-2 justify-end">
              <button className="btn btn-ghost btn-sm" onClick={() => setShowCreateTag(false)}>
                Cancel
              </button>
              <button className="btn btn-primary btn-sm" onClick={handleCreateTag}>
                Create
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
