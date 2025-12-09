import React from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { 
  EyeIcon,
  ArrowPathIcon,
  PauseIcon,
  PlayIcon,
  TrashIcon, 
  TagIcon,
  ListBulletIcon
} from '@heroicons/react/24/outline';
import { type ExtensionTab } from '../services/extension-service';

interface SortableTabProps {
  tab: ExtensionTab;
  isSelected: boolean;
  onSelect: (checked: boolean) => void;
  onAction: (action: string, id: number) => void;
  viewMode: 'detailed' | 'compact' | 'grid';
  isDragEnabled: boolean;
}

export function SortableTab({ tab, isSelected, onSelect, onAction, viewMode, isDragEnabled }: SortableTabProps) {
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

  const handleAction = (e: React.MouseEvent, action: string) => {
    e.stopPropagation(); // Prevent drag
    onAction(action, tab.id);
  };

  const isSuspended = tab.status === 'suspended';

  return (
    <div 
      ref={setNodeRef} 
      style={style} 
      {...attributes} 
      {...listeners}
      onClick={() => onSelect(!isSelected)}
      className={`${
        viewMode === 'compact' 
          ? 'flex items-center gap-3 p-2 hover:bg-base-200 rounded'
          : 'card card-compact bg-base-200 hover:bg-base-300'
      } transition-colors cursor-grab active:cursor-grabbing ${
        isSelected 
          ? 'ring-2 ring-primary' 
          : isSuspended 
            ? 'ring-1 ring-warning bg-warning/5' 
            : ''
      }`}
    >
      {viewMode === 'compact' ? (
        <>
          {isDragEnabled && (
            <div className="cursor-grab active:cursor-grabbing p-1 text-base-content/30 hover:text-base-content" data-testid="drag-handle">
              <ListBulletIcon className="w-4 h-4" />
            </div>
          )}
          <input
            type="checkbox"
            checked={isSelected}
            onChange={(e) => onSelect(e.target.checked)}
            className="checkbox checkbox-sm"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            aria-label={tab.title}
          />
          {tab.favIconUrl && (
            <img 
              src={tab.favIconUrl} 
              alt="" 
              className={`w-4 h-4 flex-shrink-0 ${isSuspended ? 'opacity-50 grayscale' : ''}`}
              onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
            />
          )}
          <div className="flex-1 min-w-0">
            <span className={`font-medium text-sm truncate block ${isSuspended ? 'text-base-content/60' : ''}`}>
              {tab.title}
            </span>
          </div>
                      <div className="flex gap-1 items-center">
                        <div className="tooltip tooltip-bottom" data-tip="Focus Tab">
                          <button
                            onClick={(e) => handleAction(e, 'activate')}
                            className="btn btn-ghost btn-xs"
                            aria-label="Focus Tab"
                          >
                            <EyeIcon className="w-3 h-3" />
                          </button>
                        </div>
                        
                        <div className="tooltip tooltip-bottom" data-tip={isSuspended ? "Unsuspend" : "Suspend"}>
                          <button
                            onClick={(e) => handleAction(e, isSuspended ? 'activate' : 'suspend')}
                            className={`btn btn-ghost btn-xs ${isSuspended ? 'text-warning' : ''}`}
                            aria-label={isSuspended ? "Unsuspend Tab" : "Suspend Tab"}
                          >
                            {isSuspended ? <PlayIcon className="w-3 h-3" /> : <PauseIcon className="w-3 h-3" />}
                          </button>
                        </div>
          
                        <div className="tooltip tooltip-bottom" data-tip="Close">
                          <button
                            onClick={(e) => handleAction(e, 'close')}
                            className="btn btn-ghost btn-xs text-error"
                            aria-label="Close Tab"
                          >
                            <TrashIcon className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </>
                ) : (
                  <div className="card-body">
                    <div className="flex items-start gap-3">
                      {isDragEnabled && (
                        <div className="cursor-grab active:cursor-grabbing p-1 text-base-content/30 hover:text-base-content" data-testid="drag-handle">
                          <ListBulletIcon className="w-4 h-4" />
                        </div>
                      )}
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={(e) => onSelect(e.target.checked)}
                        className="checkbox checkbox-sm"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={tab.title}
                      />                      
                      {tab.favIconUrl && (
                        <img 
                          src={tab.favIconUrl} 
                          alt="" 
                          className={`w-5 h-5 flex-shrink-0 ${isSuspended ? 'opacity-50 grayscale' : ''}`}
                          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                        />
                      )}
                      
                      <div className="flex-1 min-w-0">
                        <h4 className={`font-medium text-sm truncate ${isSuspended ? 'text-base-content/60' : ''}`}>
                          {tab.title}
                        </h4>
                        <p className="text-xs text-base-content/60 truncate">{tab.url}</p>
                        
                        <div className="flex items-center gap-2 mt-2">
                          {tab.pinned && (
                            <span className="badge badge-info badge-xs">Pinned</span>
                          )}
                          
                          {tab.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {tab.tags.map((tagName, index) => (
                                <span key={index} className="badge badge-outline badge-xs">
                                  {tagName}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                      
                      <div className="flex gap-1" onPointerDown={(e) => e.stopPropagation()}>
                        <div className="tooltip tooltip-left" data-tip="Focus Tab">
                          <button
                            onClick={(e) => handleAction(e, 'activate')}
                            className="btn btn-ghost btn-xs"
                            aria-label="Focus Tab"
                          >
                            <EyeIcon className="w-3 h-3" />
                          </button>
                        </div>
          
                        <div className="tooltip tooltip-left" data-tip={isSuspended ? "Unsuspend" : "Suspend"}>
                          <button
                            onClick={(e) => handleAction(e, isSuspended ? 'activate' : 'suspend')}
                            className={`btn btn-ghost btn-xs ${isSuspended ? 'text-warning' : ''}`}
                            aria-label={isSuspended ? "Unsuspend Tab" : "Suspend Tab"}
                          >
                            {isSuspended ? <PlayIcon className="w-3 h-3" /> : <PauseIcon className="w-3 h-3" />}
                          </button>
                        </div>
          
                        <div className="tooltip tooltip-left" data-tip="Close">
                          <button
                            onClick={(e) => handleAction(e, 'close')}
                            className="btn btn-ghost btn-xs text-error"
                            aria-label="Close Tab"
                          >
                            <TrashIcon className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );}
