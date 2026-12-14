'use client';
/// <reference types="chrome" />
import React, { createContext, type ReactNode, useContext, useEffect, useState } from 'react';

// Types for shared state (expand as needed)
export interface ExtensionState {
  tags: string[];
  setTags: (tags: string[]) => void;
  // Add more fields as needed
}

const ExtensionAppContext = createContext<ExtensionState | undefined>(undefined);

export function ExtensionAppProvider({ children }: { children: ReactNode }) {
  const [tags, setTags] = useState<string[]>([]);

  // Example: sync with chrome.storage
  useEffect(() => {
    // Load tags from storage on mount
    if (typeof chrome !== 'undefined' && chrome?.storage) {
      chrome.storage.sync.get(['tags'], (result: { tags?: string[] }) => {
        if (result.tags) setTags(result.tags);
      });
    }
  }, []);

  useEffect(() => {
    // Save tags to storage when changed
    if (typeof chrome !== 'undefined' && chrome?.storage) {
      chrome.storage.sync.set({ tags });
    }
  }, [tags]);

  // Listen for storage changes from other UIs
  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome?.storage) {
      const handler = (changes: { [key: string]: chrome.storage.StorageChange }, area: string) => {
        if (area === 'sync' && changes.tags) {
          setTags((changes.tags.newValue as string[]) || []);
        }
      };
      chrome.storage.onChanged.addListener(handler);
      return () => chrome.storage.onChanged.removeListener(handler);
    }
  }, []);

  return (
    <ExtensionAppContext.Provider value={{ tags, setTags }}>
      {children}
    </ExtensionAppContext.Provider>
  );
}

export function useExtensionApp() {
  const ctx = useContext(ExtensionAppContext);
  if (!ctx) throw new Error('Must use within ExtensionAppProvider');
  return ctx;
}
