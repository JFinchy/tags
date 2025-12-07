import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { 
  PlayIcon, 
  PauseIcon, 
  TrashIcon, 
  TagIcon 
} from '@heroicons/react/24/outline';

interface ExtensionTab {
  id: number;
  name: string;
  url: string;
  icon?: string;
  workspace: string;
  status: 'active' | 'suspended' | 'suspended'; // Fixed 'suspended' typo in original interface if it was there
  lastAccessed: string;
  memoryUsage?: string;
  tags: string[];
  isPinned: boolean;
  windowId: number;
}

interface SortableTabProps {
  tab: ExtensionTab;
  isSelected: boolean;
  onSelect: (checked: boolean) => void;
  onAction: (action: string, id: number) => void;
  viewMode: 'list' | 'grid';
}

export function SortableTab({ tab, isSelected, onSelect, onAction, viewMode }: SortableTabProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging
  } = useSortable({ id: tab.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 1 : 0,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div 
      ref={setNodeRef} 
      style={style} 
      {...attributes} 
      {...listeners}
      className={`card card-compact bg-base-200 hover:bg-base-300 transition-colors ${
        isSelected ? 'ring-2 ring-primary' : ''
      }`}
    >
      <div className="card-body">
        <div className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={(e) => onSelect(e.target.checked)}
            className="checkbox checkbox-sm"
            // Stop propagation so clicking checkbox doesn't trigger drag
            onPointerDown={(e) => e.stopPropagation()} 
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
          
          <div className="dropdown dropdown-left" onPointerDown={(e) => e.stopPropagation()}>
            <button className="btn btn-ghost btn-xs" tabIndex={0}>
              ⋯
            </button>
            <ul className="dropdown-content menu p-2 shadow bg-base-100 rounded-box w-52 z-[10]">
              <li>
                <button onClick={() => onAction('activate', tab.id)}>
                  <PlayIcon className="w-4 h-4" />
                  Activate
                </button>
              </li>
              <li>
                <button onClick={() => onAction('suspend', tab.id)}>
                  <PauseIcon className="w-4 h-4" />
                  Suspend
                </button>
              </li>
              <li>
                <button onClick={() => onAction('pin', tab.id)}>
                  Pin/Unpin
                </button>
              </li>
              <li>
                <button 
                  onClick={() => onAction('close', tab.id)}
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
  );
}
