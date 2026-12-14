import {
  ArrowLeftIcon,
  ChevronDownIcon,
  Cog6ToothIcon,
  MagnifyingGlassIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import * as React from 'react';

interface Tag {
  id: string;
  name: string;
  color: string;
  websiteCount: number;
}

const mockTags: Tag[] = [
  { id: '1', name: 'Development', color: 'bg-accent', websiteCount: 1 },
  { id: '2', name: 'Design', color: 'bg-secondary', websiteCount: 1 },
  { id: '3', name: 'Marketing', color: 'bg-warning', websiteCount: 1 },
  { id: '4', name: 'Social Media', color: 'bg-info', websiteCount: 1 },
  { id: '5', name: 'Productivity', color: 'bg-primary', websiteCount: 2 },
  { id: '6', name: 'Entertainment', color: 'bg-error', websiteCount: 1 },
  { id: '7', name: 'News', color: 'bg-success', websiteCount: 2 },
  { id: '8', name: 'Reference', color: 'bg-neutral', websiteCount: 1 },
  { id: '9', name: 'Shopping', color: 'bg-purple-500', websiteCount: 0 },
  { id: '10', name: 'Travel', color: 'bg-orange-500', websiteCount: 0 },
];

export interface TagManagerSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  // Optionally: pass tags, handlers, etc. for real use
}

/**
 * TagManagerSidePanel - a slide-in panel for tag management
 *
 * Usage:
 * <TagManagerSidePanel isOpen={open} onClose={() => setOpen(false)} />
 */
export function TagManagerSidePanel({ isOpen, onClose }: TagManagerSidePanelProps) {
  const [searchQuery, setSearchQuery] = React.useState('');
  const [expandedTag, setExpandedTag] = React.useState<string | null>(null);

  const filteredTags = mockTags.filter((tag) =>
    tag.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const toggleTagExpanded = (tagId: string) => {
    setExpandedTag(expandedTag === tagId ? null : tagId);
  };

  // Trap focus when open, close on ESC, etc. (optional: add for accessibility)
  React.useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  return (
    <div
      className={
        'fixed top-0 right-0 h-full w-full max-w-md z-50 transition-transform duration-300 bg-base-100 border-l border-base-300 shadow-2xl' +
        (isOpen ? ' translate-x-0' : ' translate-x-full pointer-events-none')
      }
      style={{ width: '100%', maxWidth: 420 }}
      tabIndex={-1}
      aria-modal="true"
      role="dialog"
    >
      {/* Overlay */}
      <div
        className={
          'fixed inset-0 bg-black/30 z-[-1] transition-opacity duration-300' +
          (isOpen ? ' opacity-100' : ' opacity-0 pointer-events-none')
        }
        onClick={onClose}
      />
      {/* Header */}
      <header className="p-6 border-b border-base-300">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-4">
            <button
              className="btn btn-ghost btn-square btn-sm"
              onClick={onClose}
              aria-label="Close panel"
            >
              <ArrowLeftIcon className="h-4 w-4" />
            </button>
            <h1 className="text-2xl font-bold">Tag Manager</h1>
          </div>
          <div className="flex items-center gap-2">
            <button className="btn btn-ghost btn-square btn-sm" title="Workspace Manager">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
                />
              </svg>
            </button>
            <button className="btn btn-ghost btn-square btn-sm">
              <Cog6ToothIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
        {/* Search and Add */}
        <div className="flex items-center gap-4">
          <div className="relative flex-1 max-w-md">
            <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
              <MagnifyingGlassIcon className="h-4 w-4 text-base-content/50" />
            </div>
            <input
              type="text"
              placeholder={searchQuery ? 'des' : 'Search tags or websites...'}
              className="input input-bordered w-full pl-12 pr-4 bg-base-200 border-2 border-primary"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <button className="btn btn-primary gap-2">
            <PlusIcon className="h-4 w-4" />
            Add Tag
          </button>
        </div>
      </header>
      {/* Main Content */}
      <main className="p-6 overflow-y-auto h-[calc(100vh-96px)]">
        {/* Tags Section */}
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-4">
            <svg
              className="w-4 h-4 text-base-content/70"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"
              />
            </svg>
            <h2 className="text-lg font-semibold">Tags ({filteredTags.length})</h2>
          </div>
          {/* Tags List */}
          <div className="space-y-2">
            {filteredTags.map((tag) => (
              <div
                key={tag.id}
                className="bg-base-200 rounded-lg border border-base-300 hover:shadow-sm transition-shadow"
              >
                <div className="flex items-center justify-between p-4">
                  <div className="flex items-center gap-4">
                    <div className={`w-3 h-3 rounded-full ${tag.color}`}></div>
                    <div>
                      <span className="font-medium">{tag.name}</span>
                      <span className="text-sm text-base-content/70 ml-2">
                        {tag.websiteCount} website{tag.websiteCount !== 1 ? 's' : ''}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button className="btn btn-ghost btn-square btn-sm">
                      <PencilIcon className="h-4 w-4" />
                    </button>
                    <button className="btn btn-ghost btn-square btn-sm text-error hover:bg-error/10">
                      <TrashIcon className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => toggleTagExpanded(tag.id)}
                      className="btn btn-ghost btn-square btn-sm"
                    >
                      <ChevronDownIcon
                        className={`h-4 w-4 transition-transform ${expandedTag === tag.id ? 'rotate-180' : ''}`}
                      />
                    </button>
                  </div>
                </div>
                {/* Expanded Content */}
                {expandedTag === tag.id && (
                  <div className="px-4 pb-4 border-t border-base-300 bg-base-100/50">
                    <div className="pt-3">
                      <div className="text-sm text-base-content/70 mb-2">
                        Websites using this tag:
                      </div>
                      {tag.websiteCount > 0 ? (
                        <div className="space-y-2">
                          {tag.name === 'Productivity' && (
                            <>
                              <div className="flex items-center gap-3 p-2 bg-base-100 rounded">
                                <div className="w-6 h-6 bg-gray-800 rounded flex items-center justify-center text-white text-xs">
                                  N
                                </div>
                                <span className="text-sm">Notion</span>
                              </div>
                              <div className="flex items-center gap-3 p-2 bg-base-100 rounded">
                                <div className="w-6 h-6 bg-purple-600 rounded flex items-center justify-center text-white text-xs">
                                  🎨
                                </div>
                                <span className="text-sm">Figma</span>
                              </div>
                            </>
                          )}
                          {tag.name === 'News' && (
                            <>
                              <div className="flex items-center gap-3 p-2 bg-base-100 rounded">
                                <div className="w-6 h-6 bg-blue-500 rounded flex items-center justify-center text-white text-xs">
                                  🐦
                                </div>
                                <span className="text-sm">Twitter</span>
                              </div>
                              <div className="flex items-center gap-3 p-2 bg-base-100 rounded">
                                <div className="w-6 h-6 bg-gray-700 rounded flex items-center justify-center text-white text-xs">
                                  N
                                </div>
                                <span className="text-sm">The New York Times</span>
                              </div>
                            </>
                          )}
                          {tag.websiteCount === 1 &&
                            tag.name !== 'Productivity' &&
                            tag.name !== 'News' && (
                              <div className="flex items-center gap-3 p-2 bg-base-100 rounded">
                                <div className="w-6 h-6 bg-gray-600 rounded flex items-center justify-center text-white text-xs">
                                  {tag.name[0]}
                                </div>
                                <span className="text-sm">Sample Website</span>
                              </div>
                            )}
                        </div>
                      ) : (
                        <div className="text-sm text-base-content/50 italic">
                          No websites assigned to this tag
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
          {/* No Results */}
          {filteredTags.length === 0 && (
            <div className="text-center py-12">
              <div className="text-base-content/50 text-lg">No tags found</div>
              <div className="text-base-content/30 text-sm mt-1">
                Try adjusting your search query
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
