import {
  ClipboardDocumentIcon,
  CogIcon,
  CommandLineIcon,
  EyeIcon,
  GlobeAltIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon
} from '@heroicons/react/24/outline';
import { useCallback, useEffect, useState } from 'react';

import browser from 'webextension-polyfill';

interface DevPath {
  id: string;
  name: string;
  baseUrl: string;
  queryParams: Record<string, string>;
  description?: string;
  category: 'localhost' | 'staging' | 'development' | 'testing';
}

interface StorageProfile {
  id: string;
  name: string;
  description: string;
  storageData: {
    localStorage: Record<string, string>;
    sessionStorage: Record<string, string>;
    cookies: Record<string, string>;
  };
}

interface StorageItem {
  key: string;
  value: string;
  type: 'localStorage' | 'sessionStorage' | 'cookie';
}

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
  const [devPaths, setDevPaths] = useState<DevPath[]>([]);
  const [storageProfiles, setStorageProfiles] = useState<StorageProfile[]>([]);
  const [currentStorageItems, setCurrentStorageItems] = useState<StorageItem[]>([]);
  const [activeTab, setActiveTab] = useState<'paths' | 'storage' | 'profiles'>('paths');
  const [newPath, setNewPath] = useState({ name: '', baseUrl: '', queryParams: '' });
  const [newStorageItem, setNewStorageItem] = useState({ key: '', value: '', type: 'localStorage' as const });
  const [isLoading, setIsLoading] = useState(false);

  // Load developer paths from storage
  const loadDevPaths = useCallback(async () => {
    try {
      const result = await browser.storage.local.get(['devPaths']);
      setDevPaths(result.devPaths || []);
    } catch (error) {
      console.error('Error loading dev paths:', error);
    }
  }, []);

  // Load storage profiles
  const loadStorageProfiles = useCallback(async () => {
    try {
      const result = await browser.storage.local.get(['storageProfiles']);
      setStorageProfiles(result.storageProfiles || []);
    } catch (error) {
      console.error('Error loading storage profiles:', error);
    }
  }, []);

  // Load current page's storage items
  const loadCurrentStorageItems = useCallback(async () => {
    try {
      setIsLoading(true);
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      
      if (activeTab?.id) {
        // Inject script to get storage data
        const results = await browser.scripting.executeScript({
          target: { tabId: activeTab.id },
          func: () => {
            const items: StorageItem[] = [];
            
            // Get localStorage items
            for (let i = 0; i < localStorage.length; i++) {
              const key = localStorage.key(i);
              if (key) {
                items.push({
                  key,
                  value: localStorage.getItem(key) || '',
                  type: 'localStorage'
                });
              }
            }
            
            // Get sessionStorage items
            for (let i = 0; i < sessionStorage.length; i++) {
              const key = sessionStorage.key(i);
              if (key) {
                items.push({
                  key,
                  value: sessionStorage.getItem(key) || '',
                  type: 'sessionStorage'
                });
              }
            }
            
            return items;
          }
        });
        
        if (results[0]?.result) {
          setCurrentStorageItems(results[0].result);
        }
      }
    } catch (error) {
      console.error('Error loading current storage items:', error);
      // If we can't access the page storage, clear the items
      setCurrentStorageItems([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      loadDevPaths();
      loadStorageProfiles();
      loadCurrentStorageItems();
    }
  }, [isOpen, loadDevPaths, loadStorageProfiles, loadCurrentStorageItems]);

  // Save developer path
  const saveDevPath = async () => {
    if (!newPath.name || !newPath.baseUrl) return;

    try {
      const parsedQueryParams: Record<string, string> = {};
      if (newPath.queryParams) {
        newPath.queryParams.split('&').forEach((param: string) => {
          const [key, value] = param.split('=');
          if (key && value) {
            parsedQueryParams[key] = decodeURIComponent(value);
          }
        });
      }

      const devPath: DevPath = {
        id: `path-${Date.now()}`,
        name: newPath.name,
        baseUrl: newPath.baseUrl,
        queryParams: parsedQueryParams,
        category: newPath.baseUrl.includes('localhost') ? 'localhost' : 'development'
      };

      const updatedPaths = [...devPaths, devPath];
      setDevPaths(updatedPaths);
      await browser.storage.local.set({ devPaths: updatedPaths });
      setNewPath({ name: '', baseUrl: '', queryParams: '' });
      onPathAction?.('create', devPath.id);
    } catch (error) {
      console.error('Error saving dev path:', error);
    }
  };

  // Open development URL
  const openDevUrl = async (path: DevPath) => {
    try {
      const url = new URL(path.baseUrl);
      Object.entries(path.queryParams).forEach(([key, value]: [string, string]) => {
        url.searchParams.set(key, value);
      });
      
      await browser.tabs.create({ url: url.toString() });
      onPathAction?.('open', path.id);
    } catch (error) {
      console.error('Error opening dev URL:', error);
    }
  };

  // Copy URL to clipboard
  const copyUrlToClipboard = async (path: DevPath) => {
    try {
      const url = new URL(path.baseUrl);
      Object.entries(path.queryParams).forEach(([key, value]: [string, string]) => {
        url.searchParams.set(key, value);
      });
      
      await navigator.clipboard.writeText(url.toString());
      onPathAction?.('copy', path.id);
    } catch (error) {
      console.error('Error copying URL:', error);
    }
  };

  // Delete development path
  const deleteDevPath = async (pathId: string) => {
    try {
      const updatedPaths = devPaths.filter(path => path.id !== pathId);
      setDevPaths(updatedPaths);
      await browser.storage.local.set({ devPaths: updatedPaths });
      onPathAction?.('delete', pathId);
    } catch (error) {
      console.error('Error deleting dev path:', error);
    }
  };

  // Set storage item on current page
  const setStorageItem = async () => {
    if (!newStorageItem.key || !newStorageItem.value) return;

    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      
      if (activeTab?.id) {
        await browser.scripting.executeScript({
          target: { tabId: activeTab.id },
          func: (key: string, value: string, type: string) => {
            if (type === 'localStorage') {
              localStorage.setItem(key, value);
            } else if (type === 'sessionStorage') {
              sessionStorage.setItem(key, value);
            }
          },
          args: [newStorageItem.key, newStorageItem.value, newStorageItem.type]
        });
        
        setNewStorageItem({ key: '', value: '', type: 'localStorage' });
        await loadCurrentStorageItems();
        onStorageAction?.('set', newStorageItem.key);
      }
    } catch (error) {
      console.error('Error setting storage item:', error);
    }
  };

  // Remove storage item from current page
  const removeStorageItem = async (key: string, type: 'localStorage' | 'sessionStorage') => {
    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      
      if (activeTab?.id) {
        await browser.scripting.executeScript({
          target: { tabId: activeTab.id },
          func: (key: string, type: string) => {
            if (type === 'localStorage') {
              localStorage.removeItem(key);
            } else if (type === 'sessionStorage') {
              sessionStorage.removeItem(key);
            }
          },
          args: [key, type]
        });
        
        await loadCurrentStorageItems();
        onStorageAction?.('remove', key);
      }
    } catch (error) {
      console.error('Error removing storage item:', error);
    }
  };

  // Apply storage profile
  const applyStorageProfile = async (profile: StorageProfile) => {
    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      
      if (activeTab?.id) {
        await browser.scripting.executeScript({
          target: { tabId: activeTab.id },
          func: (profileData: any) => {
            // Clear existing storage
            localStorage.clear();
            sessionStorage.clear();
            
            // Apply localStorage
            Object.entries(profileData.localStorage).forEach(([key, value]) => {
              localStorage.setItem(key, value as string);
            });
            
            // Apply sessionStorage
            Object.entries(profileData.sessionStorage).forEach(([key, value]) => {
              sessionStorage.setItem(key, value as string);
            });
          },
          args: [profile.storageData]
        });
        
        await loadCurrentStorageItems();
        onProfileAction?.('apply', profile.id);
      }
    } catch (error) {
      console.error('Error applying storage profile:', error);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-base-100 rounded-lg shadow-xl w-[800px] max-h-[700px] flex flex-col">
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

        {/* Tabs */}
        <div className="tabs tabs-bordered px-4">
          <button
            onClick={() => setActiveTab('paths')}
            className={`tab ${activeTab === 'paths' ? 'tab-active' : ''}`}
          >
            <GlobeAltIcon className="w-4 h-4 mr-2" />
            Dev Paths
          </button>
          <button
            onClick={() => setActiveTab('storage')}
            className={`tab ${activeTab === 'storage' ? 'tab-active' : ''}`}
          >
            <CommandLineIcon className="w-4 h-4 mr-2" />
            Storage Manager
          </button>
          <button
            onClick={() => setActiveTab('profiles')}
            className={`tab ${activeTab === 'profiles' ? 'tab-active' : ''}`}
          >
            <CogIcon className="w-4 h-4 mr-2" />
            Profiles
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4">
          {/* Development Paths Tab */}
          {activeTab === 'paths' && (
            <div className="space-y-4">
              {/* Add New Path */}
              <div className="card bg-base-200">
                <div className="card-body p-4">
                  <h3 className="font-semibold mb-3">Add Development Path</h3>
                  <div className="grid grid-cols-1 gap-3">
                    <input
                      type="text"
                      placeholder="Path name (e.g., Dashboard)"
                      value={newPath.name}
                      onChange={(e) => setNewPath({ ...newPath, name: e.target.value })}
                      className="input input-bordered"
                    />
                    <input
                      type="url"
                      placeholder="Base URL (e.g., http://localhost:3000/dashboard)"
                      value={newPath.baseUrl}
                      onChange={(e) => setNewPath({ ...newPath, baseUrl: e.target.value })}
                      className="input input-bordered"
                    />
                    <input
                      type="text"
                      placeholder="Query params (e.g., id=123&view=list)"
                      value={newPath.queryParams}
                      onChange={(e) => setNewPath({ ...newPath, queryParams: e.target.value })}
                      className="input input-bordered"
                    />
                    <button onClick={saveDevPath} className="btn btn-primary">
                      <PlusIcon className="w-4 h-4 mr-2" />
                      Add Path
                    </button>
                  </div>
                </div>
              </div>

              {/* Existing Paths */}
              <div className="space-y-3">
                {devPaths.map(path => (
                  <div key={path.id} className="card bg-base-200">
                    <div className="card-body p-4">
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <h4 className="font-semibold">{path.name}</h4>
                          <p className="text-sm text-base-content/70 mb-2">{path.baseUrl}</p>
                          {Object.keys(path.queryParams).length > 0 && (
                            <div className="text-xs text-base-content/60">
                              Query: {Object.entries(path.queryParams)
                                .map(([key, value]) => `${key}=${value}`)
                                .join('&')}
                            </div>
                          )}
                          <span className={`badge badge-sm mt-2 ${
                            path.category === 'localhost' ? 'badge-success' : 'badge-info'
                          }`}>
                            {path.category}
                          </span>
                        </div>
                        
                        <div className="flex gap-2">
                          <button
                            onClick={() => openDevUrl(path)}
                            className="btn btn-primary btn-sm"
                          >
                            <EyeIcon className="w-3 h-3" />
                            Open
                          </button>
                          <button
                            onClick={() => copyUrlToClipboard(path)}
                            className="btn btn-ghost btn-sm"
                          >
                            <ClipboardDocumentIcon className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => deleteDevPath(path.id)}
                            className="btn btn-ghost btn-sm text-error"
                          >
                            <TrashIcon className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
                
                {devPaths.length === 0 && (
                  <div className="text-center py-8 text-base-content/60">
                    No development paths configured yet.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Storage Manager Tab */}
          {activeTab === 'storage' && (
            <div className="space-y-4">
              {/* Add Storage Item */}
              <div className="card bg-base-200">
                <div className="card-body p-4">
                  <h3 className="font-semibold mb-3">Add Storage Item</h3>
                  <div className="grid grid-cols-1 gap-3">
                    <select
                      value={newStorageItem.type}
                      onChange={(e) => setNewStorageItem({ 
                        ...newStorageItem, 
                        type: e.target.value as 'localStorage' | 'sessionStorage' 
                      })}
                      className="select select-bordered"
                    >
                      <option value="localStorage">localStorage</option>
                      <option value="sessionStorage">sessionStorage</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Key"
                      value={newStorageItem.key}
                      onChange={(e) => setNewStorageItem({ ...newStorageItem, key: e.target.value })}
                      className="input input-bordered"
                    />
                    <textarea
                      placeholder="Value (JSON, string, etc.)"
                      value={newStorageItem.value}
                      onChange={(e) => setNewStorageItem({ ...newStorageItem, value: e.target.value })}
                      className="textarea textarea-bordered"
                      rows={3}
                    />
                    <button onClick={setStorageItem} className="btn btn-primary">
                      <PlusIcon className="w-4 h-4 mr-2" />
                      Set Item
                    </button>
                  </div>
                </div>
              </div>

              {/* Current Storage Items */}
              <div className="card bg-base-200">
                <div className="card-body p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="font-semibold">Current Page Storage</h3>
                    <button 
                      onClick={loadCurrentStorageItems}
                      className="btn btn-ghost btn-sm"
                    >
                      Refresh
                    </button>
                  </div>
                  
                  {isLoading ? (
                    <div className="flex items-center justify-center h-20">
                      <span className="loading loading-spinner loading-md"></span>
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {currentStorageItems.map((item, index) => (
                        <div key={`${item.type}-${item.key}-${index}`} className="flex items-start gap-3 p-2 bg-base-100 rounded">
                          <span className={`badge badge-sm ${
                            item.type === 'localStorage' ? 'badge-success' : 'badge-info'
                          }`}>
                            {item.type === 'localStorage' ? 'LS' : 'SS'}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="font-medium text-sm">{item.key}</div>
                            <div className="text-xs text-base-content/60 truncate" title={item.value}>
                              {item.value}
                            </div>
                          </div>
                          <button
                            onClick={() => removeStorageItem(item.key, item.type)}
                            className="btn btn-ghost btn-xs text-error"
                          >
                            <TrashIcon className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                      
                      {currentStorageItems.length === 0 && !isLoading && (
                        <div className="text-center py-4 text-base-content/60">
                          No storage items found on current page.
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Profiles Tab */}
          {activeTab === 'profiles' && (
            <div className="space-y-4">
              <div className="text-center py-8 text-base-content/60">
                Storage profiles feature coming soon!
                <br />
                <span className="text-xs">Create and apply predefined storage states for testing different user scenarios.</span>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-base-300">
          <div className="text-xs text-base-content/60">
            💡 Tip: Use this to quickly access development environments and manipulate browser storage for testing.
          </div>
        </div>
      </div>
    </div>
  );
}