import React from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { ExtensionDeveloperContent } from './contents/ExtensionDeveloperContent';

interface ExtensionDeveloperModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPathAction?: (action: string, pathId: string) => void;
  onStorageAction?: (action: string, key: string) => void;
  onProfileAction?: (action: string, profileId: string) => void;
}

export default function ExtensionDeveloperModal({ 
  isOpen, 
  onClose,
  onPathAction,
  onStorageAction,
  onProfileAction 
}: ExtensionDeveloperModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-base-100 rounded-lg shadow-xl w-[800px] h-[700px] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-base-300">
          <h2 className="text-xl font-semibold">💻 Developer Mode</h2>
          <button 
            onClick={onClose}
            className="btn btn-ghost btn-sm btn-circle"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-hidden">
          <ExtensionDeveloperContent
            onPathAction={onPathAction}
            onStorageAction={onStorageAction}
            onProfileAction={onProfileAction}
          />
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-base-300 bg-base-100">
          <div className="text-xs text-base-content/60">
            💡 Tip: Use this to quickly access development environments and manipulate browser storage for testing.
          </div>
        </div>
      </div>
    </div>
  );
}