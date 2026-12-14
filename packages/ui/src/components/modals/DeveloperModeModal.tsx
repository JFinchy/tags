'use client';

import React from 'react';
import { TagManagerProvider } from '../../contexts/TagManagerContext';
import { DeveloperModeContent } from '../features/developer-mode/DeveloperModeContent';

interface DeveloperModeModalProps {
  isOpen: boolean;
  onClose: () => void;
  isMock?: boolean;
}

export default function DeveloperModeModal({
  isOpen,
  onClose,
  isMock = false,
}: DeveloperModeModalProps) {
  if (!isOpen) return null;

  return (
    <TagManagerProvider isMock={isMock}>
      <div
        className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60]"
        onClick={onClose}
      >
        <div
          className="bg-base-100 rounded-xl shadow-2xl w-[90vw] max-w-6xl h-[80vh] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <DeveloperModeContent />
        </div>
      </div>
    </TagManagerProvider>
  );
}
