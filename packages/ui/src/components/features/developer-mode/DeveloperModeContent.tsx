'use client';

import {
  ArrowPathIcon,
  BoltIcon,
  CircleStackIcon,
  ClipboardDocumentIcon,
  EyeIcon,
  GlobeAltIcon,
  KeyIcon,
  PlusIcon,
  ServerIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import { useCallback, useEffect, useState } from 'react';
import { useTagManager } from '../../../contexts/TagManagerContext';

interface DevPath {
  id: string;
  name: string;
  baseUrl: string;
  queryParams: Record<string, string>;
  category: 'localhost' | 'staging' | 'development' | 'testing';
}

interface StorageItem {
  key: string;
  value: string;
  type: 'localStorage' | 'sessionStorage' | 'cookie';
  domain?: string;
}

export function DeveloperModeContent() {
  const { isMock, extensionService } = useTagManager();
  const [activeTab, setActiveTab] = useState<'paths' | 'page-storage' | 'ext-storage' | 'actions'>(
    'paths'
  );

  // State
  const [devPaths, setDevPaths] = useState<DevPath[]>([]);
  const [currentPageStorage, setCurrentPageStorage] = useState<StorageItem[]>([]);
  const [extensionStorage, setExtensionStorage] = useState<Record<string, any>>({});
  const [isLoading, setIsLoading] = useState(false);

  // Form State
  const [newPath, setNewPath] = useState({ name: '', baseUrl: '', queryParams: '' });
  const [newStorageItem, setNewStorageItem] = useState({
    key: '',
    value: '',
    type: 'localStorage' as const,
  });

  const loadData = useCallback(async () => {
    if (isMock) {
      // Mock data
      setDevPaths([
        {
          id: '1',
          name: 'Local Dev',
          baseUrl: 'http://localhost:3000',
          queryParams: {},
          category: 'localhost',
        },
      ]);
      return;
    }

    if (activeTab === 'paths') {
      const state = await extensionService.getExtensionState();
      setDevPaths(state.data?.workspaces?.devPaths || []);
    } else if (activeTab === 'page-storage') {
      setIsLoading(true);
      const storage = await extensionService.getPageStorage();
      const items: StorageItem[] = [
        ...storage.localStorage.map((i) => ({ ...i, type: 'localStorage' as const })),
        ...storage.sessionStorage.map((i) => ({ ...i, type: 'sessionStorage' as const })),
        ...storage.cookies.map((i) => ({ ...i, type: 'cookie' as const })),
      ];
      setCurrentPageStorage(items);
      setIsLoading(false);
    } else if (activeTab === 'ext-storage') {
      const storage = await extensionService.getExtensionStorage();
      setExtensionStorage(storage);
    }
  }, [isMock, activeTab, extensionService]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Actions
  const handleOpenUrl = async (path: DevPath) => {
    const url = new URL(path.baseUrl);
    for (const [k, v] of Object.entries(path.queryParams)) {
      url.searchParams.set(k, v);
    }
    if (isMock) {
      window.open(url.toString(), '_blank');
    } else {
      await extensionService.openDevUrl(url.toString());
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  const handleAddPath = async () => {
    if (!newPath.name || !newPath.baseUrl) return;
    const path: DevPath = {
      id: Date.now().toString(),
      name: newPath.name,
      baseUrl: newPath.baseUrl,
      queryParams: {}, // Simplify for now
      category: newPath.baseUrl.includes('localhost') ? 'localhost' : 'development',
    };

    if (isMock) {
      setDevPaths([...devPaths, path]);
    } else {
      const state = await extensionService.getExtensionState();
      const workspaces = state.data?.workspaces || {};
      const updatedPaths = [...(workspaces.devPaths || []), path];
      // Note: This is a bit hacky, normally we'd have a specific method
      await extensionService.sendMessage('UPDATE_STORAGE', { devPaths: updatedPaths });
      loadData();
    }
    setNewPath({ name: '', baseUrl: '', queryParams: '' });
  };

  const handleSetStorage = async () => {
    if (!newStorageItem.key || !newStorageItem.value) return;
    if (isMock) return;
    await extensionService.setStorageItem(
      newStorageItem.key,
      newStorageItem.value,
      newStorageItem.type
    );
    loadData();
    setNewStorageItem({ key: '', value: '', type: 'localStorage' });
  };

  const handleRemoveStorage = async (key: string, type: any) => {
    if (isMock) return;
    await extensionService.removeStorageItem(key, type);
    loadData();
  };

  const handleReload = async () => {
    if (isMock) window.location.reload();
    else await extensionService.reloadExtension();
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Tab Navigation */}
      <div className="tabs tabs-boxed mx-4 my-2">
        <button
          onClick={() => setActiveTab('paths')}
          className={`tab tab-sm ${activeTab === 'paths' ? 'tab-active' : ''}`}
        >
          <GlobeAltIcon className="w-4 h-4 mr-1" /> Paths
        </button>
        <button
          onClick={() => setActiveTab('page-storage')}
          className={`tab tab-sm ${activeTab === 'page-storage' ? 'tab-active' : ''}`}
        >
          <CircleStackIcon className="w-4 h-4 mr-1" /> Page
        </button>
        <button
          onClick={() => setActiveTab('ext-storage')}
          className={`tab tab-sm ${activeTab === 'ext-storage' ? 'tab-active' : ''}`}
        >
          <ServerIcon className="w-4 h-4 mr-1" /> Ext
        </button>
        <button
          onClick={() => setActiveTab('actions')}
          className={`tab tab-sm ${activeTab === 'actions' ? 'tab-active' : ''}`}
        >
          <BoltIcon className="w-4 h-4 mr-1" /> Actions
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {activeTab === 'paths' && (
          <>
            <div className="card bg-base-200 p-4">
              <h3 className="text-sm font-bold mb-3">Add Path</h3>
              <div className="flex flex-col gap-2">
                <input
                  type="text"
                  placeholder="Name"
                  className="input input-bordered input-sm"
                  value={newPath.name}
                  onChange={(e) => setNewPath({ ...newPath, name: e.target.value })}
                />
                <input
                  type="text"
                  placeholder="Base URL"
                  className="input input-bordered input-sm"
                  value={newPath.baseUrl}
                  onChange={(e) => setNewPath({ ...newPath, baseUrl: e.target.value })}
                />
                <button onClick={handleAddPath} className="btn btn-primary btn-sm mt-1">
                  <PlusIcon className="w-4 h-4 mr-1" /> Add Path
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {devPaths.map((path) => (
                <div
                  key={path.id}
                  className="card bg-base-100 border border-base-300 p-3 shadow-sm"
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="font-bold text-sm">{path.name}</div>
                      <div className="text-xs font-mono opacity-60 truncate max-w-[200px]">
                        {path.baseUrl}
                      </div>
                      <span className="badge badge-xs badge-ghost mt-1">{path.category}</span>
                    </div>
                    <div className="flex gap-1">
                      <button
                        onClick={() => handleOpenUrl(path)}
                        className="btn btn-ghost btn-xs text-primary"
                      >
                        <EyeIcon className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => handleCopy(path.baseUrl)}
                        className="btn btn-ghost btn-xs"
                      >
                        <ClipboardDocumentIcon className="w-3 h-3" />
                      </button>
                      <button className="btn btn-ghost btn-xs text-error">
                        <TrashIcon className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {activeTab === 'page-storage' && (
          <>
            <div className="card bg-base-200 p-4">
              <h3 className="text-sm font-bold mb-3">Add Storage Item</h3>
              <div className="flex flex-col gap-2">
                <div className="flex gap-2">
                  <select
                    className="select select-bordered select-sm flex-1"
                    value={newStorageItem.type}
                    onChange={(e) =>
                      setNewStorageItem({ ...newStorageItem, type: e.target.value as any })
                    }
                  >
                    <option value="localStorage">Local Storage</option>
                    <option value="sessionStorage">Session Storage</option>
                    <option value="cookie">Cookie</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Key"
                    className="input input-bordered input-sm flex-1"
                    value={newStorageItem.key}
                    onChange={(e) => setNewStorageItem({ ...newStorageItem, key: e.target.value })}
                  />
                </div>
                <input
                  type="text"
                  placeholder="Value"
                  className="input input-bordered input-sm"
                  value={newStorageItem.value}
                  onChange={(e) => setNewStorageItem({ ...newStorageItem, value: e.target.value })}
                />
                <button onClick={handleSetStorage} className="btn btn-primary btn-sm mt-1">
                  Set Item
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between px-1">
              <h3 className="text-xs font-bold uppercase tracking-wider opacity-50">
                Current Page Data
              </h3>
              <button onClick={loadData} className="btn btn-ghost btn-xs">
                <ArrowPathIcon className="w-3 h-3" />
              </button>
            </div>

            {isLoading ? (
              <div className="flex justify-center p-8">
                <span className="loading loading-spinner loading-md"></span>
              </div>
            ) : (
              <div className="space-y-2">
                {currentPageStorage.map((item, idx) => (
                  <div
                    key={`${item.type}-${item.key}-${idx}`}
                    className="collapse collapse-arrow bg-base-100 border border-base-300"
                  >
                    <input type="checkbox" />
                    <div className="collapse-title text-sm font-medium py-2 min-h-0 flex items-center justify-between pr-10">
                      <div className="flex items-center gap-2">
                        <span
                          className={`badge badge-xs ${item.type === 'cookie' ? 'badge-warning' : 'badge-info'}`}
                        >
                          {item.type === 'localStorage'
                            ? 'LS'
                            : item.type === 'sessionStorage'
                              ? 'SS'
                              : 'CK'}
                        </span>
                        <span className="font-mono truncate max-w-[150px]">{item.key}</span>
                      </div>
                    </div>
                    <div className="collapse-content">
                      <div className="bg-base-200 p-2 rounded text-xs font-mono break-all mb-2">
                        {item.value}
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => handleCopy(item.value)}
                          className="btn btn-ghost btn-xs"
                        >
                          Copy
                        </button>
                        <button
                          onClick={() => handleRemoveStorage(item.key, item.type)}
                          className="btn btn-ghost btn-xs text-error"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {activeTab === 'ext-storage' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1 mb-2">
              <h3 className="text-xs font-bold uppercase tracking-wider opacity-50">
                Extension Local Storage
              </h3>
              <button onClick={loadData} className="btn btn-ghost btn-xs">
                <ArrowPathIcon className="w-3 h-3" />
              </button>
            </div>
            {Object.entries(extensionStorage).map(([key, value]) => (
              <div key={key} className="collapse collapse-arrow bg-base-100 border border-base-300">
                <input type="checkbox" />
                <div className="collapse-title text-sm font-medium py-2 min-h-0">
                  <span className="font-mono">{key}</span>
                </div>
                <div className="collapse-content">
                  <pre className="bg-base-200 p-2 rounded text-xs font-mono overflow-x-auto">
                    {JSON.stringify(value, null, 2)}
                  </pre>
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'actions' && (
          <div className="space-y-4">
            <div className="card bg-base-200 p-4">
              <h3 className="text-sm font-bold mb-3">Runtime Actions</h3>
              <div className="grid grid-cols-1 gap-2">
                <button onClick={handleReload} className="btn btn-info btn-sm justify-between">
                  Reload Extension <ArrowPathIcon className="w-4 h-4" />
                </button>
                <button
                  onClick={() => extensionService.openDevUrl('chrome://extensions')}
                  className="btn btn-ghost btn-sm border-base-300 justify-between"
                >
                  Open Extensions Page <EyeIcon className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="card bg-error/10 border border-error/20 p-4">
              <h3 className="text-sm font-bold text-error mb-3">Danger Zone</h3>
              <button
                onClick={() => extensionService.clearExtensionStorage()}
                className="btn btn-error btn-sm w-full"
              >
                Clear All Storage
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
