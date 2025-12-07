import React from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { ExtensionWorkspaceContent } from './contents/ExtensionWorkspaceContent';

interface ExtensionWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onWorkspaceAction?: (action: string, workspaceId: string) => void;
  onSwitchView?: (view: 'search' | 'workspaces' | 'tags') => void;
}

export default function ExtensionWorkspaceModal({ 
  isOpen, 
  onClose,
  onWorkspaceAction,
  onSwitchView
}: ExtensionWorkspaceModalProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-base-100 rounded-lg shadow-xl w-[480px] max-h-[600px] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-base-300">
          <h2 className="text-xl font-semibold">🗂️ Workspace Manager</h2>
          <button 
            onClick={onClose}
            className="btn btn-ghost btn-sm btn-circle"
          >
            <XMarkIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-hidden">
          <ExtensionWorkspaceContent 
            onWorkspaceAction={onWorkspaceAction}
          />
        </div>
      </div>
    </div>
  );
}
