'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { 
  Tab, 
  Tag, 
  Workspace, 
  ExtensionService, 
  ExtensionTab, 
  ApiResponse 
} from '@tag-manager/core';

interface TagManagerContextType {
  isMock: boolean;
  extensionService: typeof ExtensionService;
  
  // Tabs
  tabs: ExtensionTab[];
  isLoadingTabs: boolean;
  refreshTabs: () => Promise<void>;
  activateTab: (tabId: number) => Promise<void>;
  closeTabs: (tabIds: number[]) => Promise<void>;
  suspendTab: (tabId: number) => Promise<void>;
  pinTab: (tabId: number, pinned?: boolean) => Promise<void>;
  
  // Workspaces
  workspaces: any[];
  activeWorkspace: string;
  switchWorkspace: (workspaceId: string) => Promise<void>;
  
  // Tags
  tags: any[];
  addTagToTab: (tabId: number, tagName: string) => Promise<void>;
  removeTagFromTab: (tabId: number, tagName: string) => Promise<void>;
  createTag: (name: string, color?: string) => Promise<void>;

  // Archives
  archivedTabs: any[];
  archiveTab: (tabId: number) => Promise<void>;
  restoreArchivedTab: (archiveId: string) => Promise<void>;
  deleteArchivedTab: (archiveId: string) => Promise<void>;
}

const TagManagerContext = createContext<TagManagerContextType | undefined>(undefined);

export function TagManagerProvider({ 
  children,
  isMock = false 
}: { 
  children: ReactNode;
  isMock?: boolean;
}) {
  console.log('TagManagerProvider initialization:', { isMock });
  const [tabs, setTabs] = useState<ExtensionTab[]>([]);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<string>('default');
  const [tags, setTags] = useState<any[]>([]);
  const [archivedTabs, setArchivedTabs] = useState<any[]>([]);
  const [isLoadingTabs, setIsLoadingTabs] = useState(false);

  const refreshTabs = useCallback(async () => {
    if (isMock) return;
    console.log('refreshTabs started');
    setIsLoadingTabs(true);
    try {
      const allTabs = await ExtensionService.getAllTabs();
      console.log('refreshTabs success, tabs count:', allTabs.length);
      setTabs(allTabs);
    } catch (error) {
      console.error('refreshTabs error:', error);
    } finally {
      setIsLoadingTabs(false);
    }
  }, [isMock]);

  const refreshState = useCallback(async () => {
    if (isMock) return;
    console.log('refreshState started');
    try {
      const state = await ExtensionService.getExtensionState();
      console.log('refreshState success:', state.success);
      if (state.success && state.data) {
        setWorkspaces(Object.values(state.data.workspaces || {}));
        setActiveWorkspace(state.data.activeWorkspace);
        setTags(state.data.tags || []);
        setArchivedTabs(state.data.archivedTabs || []);
      }
    } catch (error) {
      console.error('refreshState error:', error);
    }
  }, [isMock]);

  useEffect(() => {
    console.log('TagManagerProvider mounting effect...');
    if (!isMock) {
      refreshTabs();
      refreshState();
    }
  }, [isMock, refreshTabs, refreshState]);

  const activateTab = async (tabId: number) => {
    if (isMock) return;
    await ExtensionService.activateTab(tabId);
    await refreshTabs();
  };

  const closeTabs = async (tabIds: number[]) => {
    if (isMock) return;
    await ExtensionService.closeTabs(tabIds);
    await refreshTabs();
  };

  const suspendTab = async (tabId: number) => {
    if (isMock) return;
    await ExtensionService.suspendTab(tabId);
    await refreshTabs();
  };

  const pinTab = async (tabId: number, pinned: boolean = true) => {
    if (isMock) return;
    await ExtensionService.pinTab(tabId, pinned);
    await refreshTabs();
  };

  const switchWorkspace = async (workspaceId: string) => {
    if (isMock) {
      setActiveWorkspace(workspaceId);
      return;
    }
    await ExtensionService.switchWorkspace(workspaceId);
    await refreshState();
  };

  const addTagToTab = async (tabId: number, tagName: string) => {
    if (isMock) return;
    await ExtensionService.addTagToTab(tabId, tagName);
    await refreshTabs();
  };

  const removeTagFromTab = async (tabId: number, tagName: string) => {
    if (isMock) return;
    await ExtensionService.removeTagFromTab(tabId, tagName);
    await refreshTabs();
  };

  const createTag = async (name: string, color?: string) => {
    if (isMock) return;
    await ExtensionService.createTag(name, color);
    await refreshState();
  };

  const archiveTab = async (tabId: number) => {
    if (isMock) return;
    await ExtensionService.sendMessage('ARCHIVE_TAB', { tabId });
    await refreshTabs();
    await refreshState();
  };

  const restoreArchivedTab = async (archiveId: string) => {
    if (isMock) return;
    await ExtensionService.sendMessage('RESTORE_ARCHIVED_TAB', { archiveId });
    await refreshTabs();
    await refreshState();
  };

  const deleteArchivedTab = async (archiveId: string) => {
    if (isMock) return;
    await ExtensionService.sendMessage('DELETE_ARCHIVED_TAB', { archiveId });
    await refreshState();
  };

  const value = {
    isMock,
    extensionService: ExtensionService,
    tabs,
    isLoadingTabs,
    refreshTabs,
    activateTab,
    closeTabs,
    suspendTab,
    pinTab,
    workspaces,
    activeWorkspace,
    switchWorkspace,
    tags,
    addTagToTab,
    removeTagFromTab,
    createTag,
    archivedTabs,
    archiveTab,
    restoreArchivedTab,
    deleteArchivedTab
  };

  return (
    <TagManagerContext.Provider value={value}>
      {children}
    </TagManagerContext.Provider>
  );
}

export function useTagManager() {
  const context = useContext(TagManagerContext);
  if (context === undefined) {
    throw new Error('useTagManager must be used within a TagManagerProvider');
  }
  return context;
}
