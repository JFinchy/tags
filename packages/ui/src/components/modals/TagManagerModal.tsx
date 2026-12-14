'use client';

import React from 'react';
import { TagManagerProvider } from '../../contexts/TagManagerContext';
import { TagManagerContent } from '../features/tag-manager/TagManagerContent';

interface TagManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  isMock?: boolean;
}

export default function TagManagerModal({ isOpen, onClose, isMock = false }: TagManagerModalProps) {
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
          <TagManagerContent />
        </div>
      </div>
    </TagManagerProvider>
  );
}
