'use client';

import React from 'react';
import { TagManagerProvider } from '../../contexts/TagManagerContext';
import { WorkspaceManagerContent } from '../features/workspace-manager/WorkspaceManagerContent';

interface WorkspaceManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenTabSearch?: () => void;
  isMock?: boolean;
}

export default function WorkspaceManagerModal({
  isOpen,
  onClose,
  onOpenTabSearch,
  isMock = false,
}: WorkspaceManagerModalProps) {
  if (!isOpen) return null;

  return (
    <TagManagerProvider isMock={isMock}>
      <div
        className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60]"
        onClick={onClose}
      >
        <div
          className="bg-base-100 rounded-xl shadow-2xl w-[90vw] max-w-4xl h-[80vh] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <WorkspaceManagerContent onOpenTabSearch={onOpenTabSearch} onClose={onClose} />
        </div>
      </div>
    </TagManagerProvider>
  );
}
