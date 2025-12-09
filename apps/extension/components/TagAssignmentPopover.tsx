import React, { useState, useRef, useEffect } from 'react';
import { 
  TagIcon, 
  MagnifyingGlassIcon, 
  PlusIcon
} from '@heroicons/react/24/outline';
import { ExtensionService } from '../services/extension-service'; // Import ExtensionService

interface Tag {
  id: string;
  name: string;
  color: string;
}

interface TagAssignmentPopoverProps {
  tags: Tag[];
  onSelectTag: (tagName: string) => void;
  onTagCreated?: () => void; // Callback to refresh tags in parent
}

export function TagAssignmentPopover({ tags, onSelectTag, onTagCreated }: TagAssignmentPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!isOpen) return;
      const path = event.composedPath();
      const isInside = path.some(node => node === popoverRef.current);
      if (!isInside) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      // Focus input when opened
      setTimeout(() => inputRef.current?.focus(), 50);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const filteredTags = tags.filter(tag => 
    tag.name.toLowerCase().includes(filter.toLowerCase())
  );

  const handleSelect = (tagName: string) => {
    onSelectTag(tagName);
    setIsOpen(false);
    setFilter('');
  };

  const handleCreateAndSelectTag = async () => {
    if (!filter.trim()) return;
    try {
      const response = await ExtensionService.createTag(filter.trim());
      if (response.success && response.data) {
        onTagCreated?.(); // Notify parent to refresh tags
        handleSelect(response.data.name);
      } else {
        console.error('Failed to create tag:', response.message);
      }
    } catch (error) {
      console.error('Error creating tag:', error);
    }
  };

  // Check if the filtered text matches an existing tag exactly
  const tagExists = tags.some(tag => tag.name.toLowerCase() === filter.toLowerCase());
  const showCreateNewOption = filter.trim().length > 0 && !tagExists;

  return (
    <div className="relative" ref={popoverRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className={`btn btn-xs gap-2 ${isOpen ? 'btn-active' : 'btn-outline'}`}
        aria-expanded={isOpen}
      >
        <TagIcon className="w-3 h-3" />
        + Add Tag
      </button>

      {isOpen && (
        <div className="absolute left-0 top-full mt-2 w-48 bg-base-100 rounded-lg shadow-xl border border-base-300 z-50 flex flex-col overflow-hidden" role="dialog" aria-label="Tag Assignment Popover">
          <div className="p-2 border-b border-base-200">
            <div className="relative">
              <MagnifyingGlassIcon className="w-4 h-4 absolute left-2 top-1/2 transform -translate-y-1/2 text-base-content/50" />
              <input
                ref={inputRef}
                type="text"
                placeholder="Search or create tag..."
                className="input input-sm input-bordered w-full pl-8"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && showCreateNewOption) {
                    handleCreateAndSelectTag();
                  } else if (e.key === 'Enter' && filteredTags.length > 0) {
                    handleSelect(filteredTags[0].name); // Select first filtered tag on enter
                  }
                }}
              />
            </div>
          </div>
          
          <div className="max-h-48 overflow-y-auto p-1">
            {showCreateNewOption && (
              <button
                onClick={handleCreateAndSelectTag}
                className="w-full text-left px-3 py-2 text-sm text-primary hover:bg-base-200 rounded flex items-center gap-2 transition-colors"
              >
                <PlusIcon className="w-4 h-4" /> Create "{filter}"
              </button>
            )}
            {filteredTags.length > 0 ? (
              <div className="space-y-1">
                {filteredTags.map(tag => (
                  <button
                    key={tag.id}
                    onClick={() => handleSelect(tag.name)}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-base-200 rounded flex items-center gap-2 transition-colors"
                  >
                    <div 
                      className="w-2 h-2 rounded-full" 
                      style={{ backgroundColor: tag.color }}
                    />
                    {tag.name}
                  </button>
                ))}
              </div>
            ) : (
              !showCreateNewOption && (
                <div className="p-3 text-center text-xs text-base-content/50">
                  No tags found
                </div>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}

