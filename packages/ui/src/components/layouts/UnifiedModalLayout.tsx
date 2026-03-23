import React from 'react';
import { 
  Squares2X2Icon,
  MagnifyingGlassIcon,
  TagIcon,
  CommandLineIcon,
  XMarkIcon
} from '@heroicons/react/24/outline';
import { ThemeSelector } from '../ui/theme-selector';
import { TagManagerProvider } from '../../contexts/TagManagerContext';

interface UnifiedModalLayoutProps {
  children: React.ReactNode;
  activeView: 'search' | 'workspaces' | 'tags' | 'developer' | null;
  onSwitchView: (view: 'search' | 'workspaces' | 'tags' | 'developer') => void;
  onClose: () => void;
  isMock?: boolean;
}

export function UnifiedModalLayout({ 
  children, 
  activeView, 
  onSwitchView,
  onClose,
  isMock = false
}: UnifiedModalLayoutProps) {
  return (
    <div 
      className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[2147483647]"
      onClick={onClose}
    >
      <div 
        className="bg-base-100 rounded-lg shadow-xl w-[800px] h-[600px] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        
        {/* Header & Navigation */}
        <div className="border-b border-base-300 flex flex-col">
          {/* Top Bar */}
          <div className="p-4 flex justify-between items-start pb-2">
            <div>
              <h1 className="text-xl font-bold text-base-content flex items-center gap-2">
                🏷️ Tag Manager
                <span className="badge badge-sm badge-ghost">Beta</span>
              </h1>
            </div>
            <div className="flex items-center gap-2">
              <ThemeSelector />
              <button 
                onClick={onClose}
                className="btn btn-ghost btn-sm btn-circle"
              >
                <XMarkIcon className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="px-4 flex gap-2">
            <button
              onClick={() => onSwitchView('workspaces')}
              className={`btn btn-sm ${activeView === 'workspaces' ? 'btn-primary' : 'btn-ghost'} gap-2`}
            >
              <Squares2X2Icon className="w-4 h-4" />
              Workspaces
            </button>
            <button
              onClick={() => onSwitchView('search')}
              className={`btn btn-sm ${activeView === 'search' ? 'btn-primary' : 'btn-ghost'} gap-2`}
            >
              <MagnifyingGlassIcon className="w-4 h-4" />
              Search Tabs
            </button>
            <button
              onClick={() => onSwitchView('tags')}
              className={`btn btn-sm ${activeView === 'tags' ? 'btn-primary' : 'btn-ghost'} gap-2`}
            >
              <TagIcon className="w-4 h-4" />
              Tag Manager
            </button>
            <div className="flex-1"></div>
            <button
              onClick={() => onSwitchView('developer')}
              className={`btn btn-sm ${activeView === 'developer' ? 'btn-primary' : 'btn-ghost'} gap-2`}
            >
              <CommandLineIcon className="w-4 h-4" />
              Dev Mode
            </button>
          </div>
          <div className="h-2"></div>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 overflow-hidden relative bg-base-200/30">
          {children}
        </div>
      </div>
    </div>
  );
}
