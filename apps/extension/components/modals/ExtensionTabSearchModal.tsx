import React from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { ExtensionTabSearchContent } from './contents/ExtensionTabSearchContent';

interface ExtensionTabSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onTabAction?: (action: string, tabId: number) => void;
  onBulkAction?: (action: string, tabIds: number[]) => void;
  onSwitchView?: (view: 'search' | 'workspaces' | 'tags') => void;
}

export default function ExtensionTabSearchModal({ 
  isOpen, 
  onClose,
  onTabAction,
  onBulkAction,
  onSwitchView
}: ExtensionTabSearchModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-base-100 rounded-lg shadow-xl w-[600px] max-h-[700px] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-base-300">
          <h2 className="text-xl font-semibold">🔍 Tab Search</h2>
          <button 
            onClick={onClose}
            className="btn btn-ghost btn-sm btn-circle"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-hidden">
          <ExtensionTabSearchContent 
            onTabAction={onTabAction}
            onBulkAction={onBulkAction}
          />
        </div>
      </div>
    </div>
  );
}
