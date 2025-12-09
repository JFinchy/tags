import React, { useCallback, useEffect, useState } from 'react';
import {
  ClipboardDocumentIcon,
  CogIcon,
  CommandLineIcon,
  EyeIcon,
  GlobeAltIcon,
  PlusIcon,
  TrashIcon,
  ArrowPathIcon,
  ServerIcon,
  BoltIcon
} from '@heroicons/react/24/outline';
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
  type: 'localStorage' | 'sessionStorage' | 'cookie' | 'extension';
}

interface ExtensionDeveloperContentProps {
  onPathAction?: (action: string, pathId: string) => void;
  onStorageAction?: (action: string, key: string) => void;
  onProfileAction?: (action: string, profileId: string) => void;
}

export function ExtensionDeveloperContent({
  onPathAction,
  onStorageAction,
  onProfileAction
}: ExtensionDeveloperContentProps) {
  const [activeTab, setActiveTab] = useState<'paths' | 'page-storage' | 'ext-storage' | 'actions' | 'profiles'>('paths');
  
  // State
  const [devPaths, setDevPaths] = useState<DevPath[]>([]);
  const [currentStorageItems, setCurrentStorageItems] = useState<StorageItem[]>([]);
  const [extensionStorageItems, setExtensionStorageItems] = useState<Record<string, any>>({});
  const [isLoading, setIsLoading] = useState(false);
  
  // Form State
  const [newPath, setNewPath] = useState({ name: '', baseUrl: '', queryParams: '' });
  const [newStorageItem, setNewStorageItem] = useState({ key: '', value: '', type: 'localStorage' as const });

  // --- Loaders ---

  const loadDevPaths = useCallback(async () => {
    try {
      const result = await browser.storage.local.get(['devPaths']);
      setDevPaths(result.devPaths || []);
    } catch (error) {
      console.error('Error loading dev paths:', error);
    }
  }, []);

  const loadExtensionStorage = useCallback(async () => {
    try {
      const data = await browser.storage.local.get(null);
      setExtensionStorageItems(data);
    } catch (error) {
      console.error('Error loading extension storage:', error);
    }
  }, []);

  const loadCurrentPageStorage = useCallback(async () => {
    try {
      setIsLoading(true);
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      
      if (activeTab?.id) {
        const results = await browser.scripting.executeScript({
          target: { tabId: activeTab.id },
          func: () => {
            const items: StorageItem[] = [];
            for (let i = 0; i < localStorage.length; i++) {
              const key = localStorage.key(i);
              if (key) items.push({ key, value: localStorage.getItem(key) || '', type: 'localStorage' });
            }
            for (let i = 0; i < sessionStorage.length; i++) {
              const key = sessionStorage.key(i);
              if (key) items.push({ key, value: sessionStorage.getItem(key) || '', type: 'sessionStorage' });
            }
            return items;
          }
        });
        
        if (results[0]?.result) {
          setCurrentStorageItems(results[0].result);
        }
      }
    } catch (error) {
      console.error('Error loading page storage:', error);
      setCurrentStorageItems([]);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDevPaths();
    loadExtensionStorage();
    if (activeTab === 'page-storage') {
      loadCurrentPageStorage();
    }
  }, [loadDevPaths, loadExtensionStorage, loadCurrentPageStorage, activeTab]);

  // --- Actions ---

  const saveDevPath = async () => {
    if (!newPath.name || !newPath.baseUrl) return;
    try {
      const parsedQueryParams: Record<string, string> = {};
      if (newPath.queryParams) {
        newPath.queryParams.split('&').forEach((param: string) => {
          const [key, value] = param.split('=');
          if (key && value) parsedQueryParams[key] = decodeURIComponent(value);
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

  const deleteDevPath = async (pathId: string) => {
    const updatedPaths = devPaths.filter(path => path.id !== pathId);
    setDevPaths(updatedPaths);
    await browser.storage.local.set({ devPaths: updatedPaths });
    onPathAction?.('delete', pathId);
  };

  const openDevUrl = async (path: DevPath) => {
    const url = new URL(path.baseUrl);
    Object.entries(path.queryParams).forEach(([key, value]) => url.searchParams.set(key, value));
    await browser.tabs.create({ url: url.toString() });
    onPathAction?.('open', path.id);
  };

  const copyUrlToClipboard = async (path: DevPath) => {
      const url = new URL(path.baseUrl);
      Object.entries(path.queryParams).forEach(([key, value]) => url.searchParams.set(key, value));
      await navigator.clipboard.writeText(url.toString());
      onPathAction?.('copy', path.id);
  };

  // Page Storage Actions
  const setPageStorageItem = async () => {
    if (!newStorageItem.key || !newStorageItem.value) return;
    try {
      const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (activeTab?.id) {
        await browser.scripting.executeScript({
          target: { tabId: activeTab.id },
          func: (key, value, type) => {
            if (type === 'localStorage') localStorage.setItem(key, value);
            else if (type === 'sessionStorage') sessionStorage.setItem(key, value);
          },
          args: [newStorageItem.key, newStorageItem.value, newStorageItem.type]
        });
        setNewStorageItem({ key: '', value: '', type: 'localStorage' });
        await loadCurrentPageStorage();
        onStorageAction?.('set', newStorageItem.key);
      }
    } catch (error) {
      console.error('Error setting storage item:', error);
    }
  };

  const removePageStorageItem = async (key: string, type: 'localStorage' | 'sessionStorage') => {
     const [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
     if (activeTab?.id) {
       await browser.scripting.executeScript({
         target: { tabId: activeTab.id },
         func: (key, type) => {
           if (type === 'localStorage') localStorage.removeItem(key);
           else if (type === 'sessionStorage') sessionStorage.removeItem(key);
         },
         args: [key, type]
       });
       await loadCurrentPageStorage();
       onStorageAction?.('remove', key);
     }
  };

  // Extension Storage Actions
  const removeExtensionStorageItem = async (key: string) => {
      await browser.storage.local.remove(key);
      await loadExtensionStorage();
      onStorageAction?.('remove-ext', key);
  };

  const clearExtensionStorage = async () => {
      if (confirm('Are you sure you want to clear ALL extension data? This cannot be undone.')) {
          await browser.storage.local.clear();
          await loadExtensionStorage();
          onStorageAction?.('clear-ext', 'all');
      }
  };

  const reloadExtension = () => {
      browser.runtime.reload();
  };

  return (
    <div className="flex flex-col h-full">
      {/* Tabs */}
      <div className="tabs tabs-bordered px-4 bg-base-100 border-b border-base-300">
        <button
          onClick={() => setActiveTab('paths')}
          className={`tab ${activeTab === 'paths' ? 'tab-active' : ''}`}
        >
          <GlobeAltIcon className="w-4 h-4 mr-2" />
          Paths
        </button>
        <button
          onClick={() => setActiveTab('page-storage')}
          className={`tab ${activeTab === 'page-storage' ? 'tab-active' : ''}`}
        >
          <CommandLineIcon className="w-4 h-4 mr-2" />
          Page Storage
        </button>
        <button
          onClick={() => setActiveTab('ext-storage')}
          className={`tab ${activeTab === 'ext-storage' ? 'tab-active' : ''}`}
        >
          <ServerIcon className="w-4 h-4 mr-2" />
          Ext Storage
        </button>
        <button
          onClick={() => setActiveTab('actions')}
          className={`tab ${activeTab === 'actions' ? 'tab-active' : ''}`}
        >
          <BoltIcon className="w-4 h-4 mr-2" />
          Actions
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
      <div className="flex-1 overflow-y-auto p-4 bg-base-200/30">
        
        {/* Development Paths */}
        {activeTab === 'paths' && (
          <div className="space-y-4">
            <div className="card bg-base-100 shadow-sm">
              <div className="card-body p-4">
                <h3 className="font-semibold mb-3">Add Development Path</h3>
                <div className="grid grid-cols-1 gap-3">
                  <input
                    type="text"
                    placeholder="Path name (e.g., Dashboard)"
                    value={newPath.name}
                    onChange={(e) => setNewPath({ ...newPath, name: e.target.value })}
                    className="input input-bordered input-sm"
                  />
                  <input
                    type="url"
                    placeholder="Base URL (e.g., http://localhost:3000/dashboard)"
                    value={newPath.baseUrl}
                    onChange={(e) => setNewPath({ ...newPath, baseUrl: e.target.value })}
                    className="input input-bordered input-sm"
                  />
                  <input
                    type="text"
                    placeholder="Query params (e.g., id=123&view=list)"
                    value={newPath.queryParams}
                    onChange={(e) => setNewPath({ ...newPath, queryParams: e.target.value })}
                    className="input input-bordered input-sm"
                  />
                  <button onClick={saveDevPath} className="btn btn-primary btn-sm">
                    <PlusIcon className="w-4 h-4 mr-2" />
                    Add Path
                  </button>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              {devPaths.map(path => (
                <div key={path.id} className="card bg-base-100 shadow-sm">
                  <div className="card-body p-4">
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <h4 className="font-semibold text-sm">{path.name}</h4>
                        <p className="text-xs text-base-content/70 mb-1">{path.baseUrl}</p>
                        {Object.keys(path.queryParams).length > 0 && (
                          <div className="text-xs text-base-content/60">
                            Query: {Object.entries(path.queryParams)
                              .map(([key, value]) => `${key}=${value}`)
                              .join('&')}
                          </div>
                        )}
                        <span className={`badge badge-xs mt-2 ${
                          path.category === 'localhost' ? 'badge-success' : 'badge-info'
                        }`}>
                          {path.category}
                        </span>
                      </div>
                      
                      <div className="flex gap-2">
                        <button onClick={() => openDevUrl(path)} className="btn btn-primary btn-xs">
                          <EyeIcon className="w-3 h-3" />
                          Open
                        </button>
                        <button onClick={() => copyUrlToClipboard(path)} className="btn btn-ghost btn-xs">
                          <ClipboardDocumentIcon className="w-3 h-3" />
                        </button>
                        <button onClick={() => deleteDevPath(path.id)} className="btn btn-ghost btn-xs text-error">
                          <TrashIcon className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
              {devPaths.length === 0 && (
                <div className="text-center py-8 text-base-content/60 text-sm">
                  No development paths configured yet.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Page Storage */}
        {activeTab === 'page-storage' && (
          <div className="space-y-4">
            <div className="card bg-base-100 shadow-sm">
              <div className="card-body p-4">
                <h3 className="font-semibold mb-3">Add Storage Item</h3>
                <div className="grid grid-cols-1 gap-3">
                  <select
                    value={newStorageItem.type}
                    onChange={(e) => setNewStorageItem({ ...newStorageItem, type: e.target.value as any })}
                    className="select select-bordered select-sm"
                  >
                    <option value="localStorage">localStorage</option>
                    <option value="sessionStorage">sessionStorage</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Key"
                    value={newStorageItem.key}
                    onChange={(e) => setNewStorageItem({ ...newStorageItem, key: e.target.value })}
                    className="input input-bordered input-sm"
                  />
                  <textarea
                    placeholder="Value"
                    value={newStorageItem.value}
                    onChange={(e) => setNewStorageItem({ ...newStorageItem, value: e.target.value })}
                    className="textarea textarea-bordered textarea-sm"
                    rows={2}
                  />
                  <button onClick={setPageStorageItem} className="btn btn-primary btn-sm">
                    <PlusIcon className="w-4 h-4 mr-2" />
                    Set Item
                  </button>
                </div>
              </div>
            </div>

            <div className="card bg-base-100 shadow-sm">
              <div className="card-body p-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-semibold">Current Page Storage</h3>
                  <button onClick={loadCurrentPageStorage} className="btn btn-ghost btn-xs">
                    <ArrowPathIcon className="w-4 h-4" />
                  </button>
                </div>
                
                {isLoading ? (
                  <div className="flex justify-center p-4">
                    <span className="loading loading-spinner loading-sm"></span>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[400px] overflow-y-auto">
                    {currentStorageItems.map((item, index) => (
                      <div key={`${item.type}-${item.key}-${index}`} className="flex items-start gap-3 p-2 bg-base-200/50 rounded hover:bg-base-200">
                        <span className={`badge badge-xs mt-1 ${
                          item.type === 'localStorage' ? 'badge-success' : 'badge-info'
                        }`}>
                          {item.type === 'localStorage' ? 'LS' : 'SS'}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-sm font-mono">{item.key}</div>
                          <div className="text-xs text-base-content/60 break-all font-mono">
                            {item.value}
                          </div>
                        </div>
                        <button
                          onClick={() => removePageStorageItem(item.key, item.type as any)}
                          className="btn btn-ghost btn-xs text-error"
                        >
                          <TrashIcon className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    {currentStorageItems.length === 0 && (
                      <div className="text-center py-4 text-base-content/60 text-sm">
                        No storage items found.
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Extension Storage */}
        {activeTab === 'ext-storage' && (
          <div className="space-y-4">
            <div className="alert alert-warning shadow-sm">
              <BoltIcon className="w-5 h-5" />
              <span className="text-xs">Modifying extension storage directly can break the extension. Proceed with caution.</span>
            </div>

            <div className="card bg-base-100 shadow-sm">
              <div className="card-body p-4">
                <div className="flex items-center justify-between mb-3">
                    <h3 className="font-semibold">Browser Storage (Local)</h3>
                    <button onClick={loadExtensionStorage} className="btn btn-ghost btn-xs">
                        <ArrowPathIcon className="w-4 h-4" />
                    </button>
                </div>

                <div className="space-y-2">
                    {Object.entries(extensionStorageItems).map(([key, value]) => (
                        <div key={key} className="collapse collapse-arrow bg-base-200">
                            <input type="checkbox" /> 
                            <div className="collapse-title text-sm font-medium font-mono flex items-center justify-between pr-8">
                                <span>{key}</span>
                                <span className="text-xs text-base-content/50 font-normal">
                                    {Array.isArray(value) ? `Array[${value.length}]` : typeof value}
                                </span>
                            </div>
                            <div className="collapse-content"> 
                                <pre className="text-xs overflow-x-auto bg-base-300 p-2 rounded">
                                    {JSON.stringify(value, null, 2)}
                                </pre>
                                <div className="flex justify-end mt-2">
                                    <button 
                                        onClick={() => removeExtensionStorageItem(key)}
                                        className="btn btn-xs btn-error btn-outline"
                                    >
                                        Delete Key
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}
                     {Object.keys(extensionStorageItems).length === 0 && (
                      <div className="text-center py-4 text-base-content/60 text-sm">
                        Extension storage is empty.
                      </div>
                    )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Actions */}
        {activeTab === 'actions' && (
             <div className="space-y-4">
                 <div className="card bg-base-100 shadow-sm border-l-4 border-error">
                     <div className="card-body p-4">
                         <h3 className="font-bold text-error">Danger Zone</h3>
                         <p className="text-sm text-base-content/70">Destructive actions that affect the extension state.</p>
                         
                         <div className="divider my-1"></div>
                         
                         <div className="flex items-center justify-between">
                             <div>
                                 <div className="font-medium">Clear All Extension Data</div>
                                 <div className="text-xs text-base-content/60">Removes all workspaces, tags, and settings.</div>
                             </div>
                             <button onClick={clearExtensionStorage} className="btn btn-error btn-sm">
                                 Clear Data
                             </button>
                         </div>
                     </div>
                 </div>

                 <div className="card bg-base-100 shadow-sm border-l-4 border-info">
                     <div className="card-body p-4">
                         <h3 className="font-bold text-info">Runtime</h3>
                         <div className="flex items-center justify-between mt-2">
                             <div>
                                 <div className="font-medium">Reload Extension</div>
                                 <div className="text-xs text-base-content/60">Reloads the runtime (background script & content scripts).</div>
                             </div>
                             <button onClick={reloadExtension} className="btn btn-info btn-sm">
                                 Reload
                             </button>
                         </div>
                     </div>
                 </div>
             </div>
        )}

        {/* Profiles */}
        {activeTab === 'profiles' && (
          <div className="space-y-4">
            <div className="text-center py-12 text-base-content/60">
              <CogIcon className="w-12 h-12 mx-auto mb-2 opacity-50" />
              <h3 className="font-semibold">Profiles Coming Soon</h3>
              <p className="text-xs max-w-xs mx-auto mt-1">
                Create and apply predefined storage states for different testing scenarios.
              </p>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
