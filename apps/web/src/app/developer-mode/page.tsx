'use client';

import {
  ArrowLeftIcon,
  CircleStackIcon,
  ClipboardDocumentIcon,
  CodeBracketIcon,
  Cog6ToothIcon,
  DocumentDuplicateIcon,
  EyeIcon,
  FolderIcon,
  GlobeAltIcon,
  KeyIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { Switch } from '@tag-manager/ui';
import Link from 'next/link';
import { useState } from 'react';

interface DeveloperPath {
  id: string;
  name: string;
  path: string;
  tags: string[];
  status: 'active' | 'inactive';
  type: 'local' | 'remote';
  queryParams: Record<string, string>;
  storageProfile?: string; // Reference to storage profile
}

interface StorageItem {
  id: string;
  type: 'localStorage' | 'sessionStorage' | 'cookies';
  key: string;
  value: string;
  domain?: string;
  pathId?: string; // Associated with specific path
}

interface StorageProfile {
  id: string;
  name: string;
  description: string;
  urlPattern: string;
  storageItems: StorageItem[];
  autoApply: boolean;
}

const mockStorageProfiles: StorageProfile[] = [
  {
    id: 'auth-profile',
    name: 'Authenticated User',
    description: 'Default authentication tokens and user preferences',
    urlPattern: 'localhost:3000',
    autoApply: true,
    storageItems: [
      {
        id: 'auth-1',
        type: 'localStorage',
        key: 'auth_token',
        value: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
        domain: 'localhost:3000',
      },
      {
        id: 'auth-2',
        type: 'localStorage',
        key: 'user_id',
        value: 'user_123',
        domain: 'localhost:3000',
      },
    ],
  },
  {
    id: 'admin-profile',
    name: 'Admin User',
    description: 'Admin privileges and debugging flags',
    urlPattern: 'localhost:3000/admin',
    autoApply: false,
    storageItems: [
      {
        id: 'admin-1',
        type: 'localStorage',
        key: 'user_role',
        value: 'admin',
        domain: 'localhost:3000',
      },
      {
        id: 'admin-2',
        type: 'localStorage',
        key: 'debug_mode',
        value: 'true',
        domain: 'localhost:3000',
      },
    ],
  },
];

const mockPaths: DeveloperPath[] = [
  {
    id: '1',
    name: 'Local Dashboard',
    path: 'http://localhost:3000/dashboard',
    tags: ['Development', 'Local'],
    status: 'active',
    type: 'local',
    queryParams: { id: '123', view: 'list' },
    storageProfile: 'auth-profile',
  },
  {
    id: '2',
    name: 'Products Admin',
    path: 'http://localhost:3000/admin/products',
    tags: ['Admin', 'Local'],
    status: 'inactive',
    type: 'local',
    queryParams: { sort: 'name' },
    storageProfile: 'admin-profile',
  },
  {
    id: '3',
    name: 'User Profile',
    path: 'http://localhost:3000/profile',
    tags: ['User', 'Local'],
    status: 'active',
    type: 'local',
    queryParams: {},
    storageProfile: 'auth-profile',
  },
];

const mockStorage: StorageItem[] = [
  {
    id: '1',
    type: 'localStorage',
    key: 'debug_mode',
    value: 'true',
    domain: 'localhost:3000',
  },
  {
    id: '2',
    type: 'localStorage',
    key: 'feature_flags',
    value: '{"newUI":true,"betaFeatures":false,"mockAPI":true}',
    domain: 'localhost:3000',
  },
  {
    id: '3',
    type: 'localStorage',
    key: 'theme_preference',
    value: 'dark',
    domain: 'localhost:3000',
  },
  {
    id: '4',
    type: 'sessionStorage',
    key: 'build_timestamp',
    value: '1703123456789',
    domain: 'localhost:3000',
  },
  {
    id: '5',
    type: 'localStorage',
    key: 'api_endpoint',
    value: 'http://localhost:3001/api',
    domain: 'localhost:3000',
  },
  {
    id: '6',
    type: 'localStorage',
    key: 'sidebar_collapsed',
    value: 'false',
    domain: 'localhost:3000',
  },
];

export default function DeveloperModePage() {
  const [activeTab, setActiveTab] = useState<'paths' | 'storage' | 'profiles'>('paths');
  const [showAddPath, setShowAddPath] = useState(false);
  const [showAddStorage, setShowAddStorage] = useState(false);
  const [showAddProfile, setShowAddProfile] = useState(false);
  const [baseUrl, setBaseUrl] = useState('http://localhost:3000');
  const [selectedProfile, setSelectedProfile] = useState<string | null>(null);

  const [newPath, setNewPath] = useState({
    name: '',
    path: '',
    tags: [] as string[],
    queryParams: {} as Record<string, string>,
    storageProfile: '',
  });

  const [newStorage, setNewStorage] = useState({
    type: 'localStorage' as const,
    key: '',
    value: '',
    pathId: '',
  });

  const [newProfile, setNewProfile] = useState({
    name: '',
    description: '',
    urlPattern: '',
    autoApply: false,
  });

  const [tempQueryKey, setTempQueryKey] = useState('');
  const [tempQueryValue, setTempQueryValue] = useState('');

  const addQueryParam = () => {
    if (tempQueryKey && tempQueryValue) {
      setNewPath((prev) => ({
        ...prev,
        queryParams: {
          ...prev.queryParams,
          [tempQueryKey]: tempQueryValue,
        },
      }));
      setTempQueryKey('');
      setTempQueryValue('');
    }
  };

  const removeQueryParam = (key: string) => {
    setNewPath((prev) => ({
      ...prev,
      queryParams: Object.fromEntries(Object.entries(prev.queryParams).filter(([k]) => k !== key)),
    }));
  };

  const handleCreatePath = () => {
    console.log('Creating path:', newPath);
    setShowAddPath(false);
    setNewPath({
      name: '',
      path: '',
      tags: [],
      queryParams: {},
      storageProfile: '',
    });
  };

  const handleCreateStorage = () => {
    console.log('Creating storage item:', newStorage);
    setShowAddStorage(false);
    setNewStorage({
      type: 'localStorage',
      key: '',
      value: '',
      pathId: '',
    });
  };

  const handleCreateProfile = () => {
    console.log('Creating storage profile:', newProfile);
    setShowAddProfile(false);
    setNewProfile({
      name: '',
      description: '',
      urlPattern: '',
      autoApply: false,
    });
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  return (
    <div className="min-h-screen bg-base-100">
      {/* Header */}
      <header className="p-6 border-b border-base-300">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link href="/workspace-manager" className="btn btn-ghost btn-square btn-sm">
              <ArrowLeftIcon className="h-4 w-4" />
            </Link>
            <div>
              <h1 className="text-2xl font-bold flex items-center gap-2">
                <CodeBracketIcon className="h-6 w-6" />
                Developer Mode
              </h1>
              <p className="text-sm text-base-content/70">
                Development paths and browser storage management
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center">
              <Switch color="success" defaultChecked />
              <span className="text-sm ml-2">Developer Mode</span>
            </div>

            <button className="btn btn-ghost btn-square btn-sm" title="Settings">
              <Cog6ToothIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex gap-1 mt-6">
          <button
            onClick={() => setActiveTab('paths')}
            className={`px-6 py-3 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'paths'
                ? 'bg-primary text-primary-content'
                : 'bg-base-200 text-base-content hover:bg-base-300'
            }`}
          >
            <FolderIcon className="w-4 h-4 inline mr-2" />
            Developer Paths
          </button>
          <button
            onClick={() => setActiveTab('storage')}
            className={`px-6 py-3 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'storage'
                ? 'bg-primary text-primary-content'
                : 'bg-base-200 text-base-content hover:bg-base-300'
            }`}
          >
            <CircleStackIcon className="w-4 h-4 inline mr-2" />
            Storage Management
          </button>
          <button
            onClick={() => setActiveTab('profiles')}
            className={`px-6 py-3 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'profiles'
                ? 'bg-primary text-primary-content'
                : 'bg-base-200 text-base-content hover:bg-base-300'
            }`}
          >
            <KeyIcon className="w-4 h-4 inline mr-2" />
            Storage Profiles
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="p-6">
        {activeTab === 'paths' ? (
          <>
            {/* Base URL Configuration */}
            <div className="mb-6">
              <label className="label">
                <span className="label-text font-medium">Localhost Base URL</span>
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  className="input input-bordered flex-1 max-w-md"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="http://localhost:3000"
                />
                <button className="btn btn-outline btn-sm">Update</button>
              </div>
            </div>

            {/* Paths Section */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-semibold">Developer Paths</h2>
                <button
                  onClick={() => setShowAddPath(true)}
                  className="btn btn-primary btn-sm gap-2"
                >
                  <PlusIcon className="h-4 w-4" />
                  Add Path
                </button>
              </div>

              <div className="space-y-4">
                {mockPaths.map((path) => (
                  <div key={path.id} className="card bg-base-200 shadow-sm">
                    <div className="card-body p-4">
                      <div className="flex items-start justify-between">
                        <div className="flex items-start gap-3">
                          <input
                            type="checkbox"
                            className="checkbox checkbox-sm mt-1"
                            checked={path.status === 'active'}
                            readOnly
                          />
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-2">
                              <h3 className="font-semibold">{path.name}</h3>
                              <span
                                className={`badge badge-sm ${path.status === 'active' ? 'badge-success' : 'badge-outline'}`}
                              >
                                {path.type}
                              </span>
                              {path.storageProfile && (
                                <span className="badge badge-secondary badge-xs">
                                  {
                                    mockStorageProfiles.find((p) => p.id === path.storageProfile)
                                      ?.name
                                  }
                                </span>
                              )}
                            </div>

                            <div className="text-sm text-base-content/70 mb-2 font-mono bg-base-300 p-2 rounded">
                              {path.path}
                              {Object.keys(path.queryParams).length > 0 && (
                                <>
                                  ?
                                  {Object.entries(path.queryParams).map(([key, value], idx) => (
                                    <span key={key}>
                                      {idx > 0 && '&'}
                                      <span className="text-primary">{key}</span>=
                                      <span className="text-secondary">{value}</span>
                                    </span>
                                  ))}
                                </>
                              )}
                            </div>

                            <div className="flex gap-1">
                              {path.tags.map((tag) => (
                                <span key={tag} className="badge badge-outline badge-xs">
                                  {tag}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => copyToClipboard(path.path)}
                            className="btn btn-ghost btn-square btn-xs"
                            title="Copy URL"
                          >
                            <ClipboardDocumentIcon className="h-3 w-3" />
                          </button>
                          <button
                            onClick={() => window.open(path.path, '_blank')}
                            className="btn btn-ghost btn-square btn-xs"
                            title="Open in new tab"
                          >
                            <GlobeAltIcon className="h-3 w-3" />
                          </button>
                          <div className="dropdown dropdown-end">
                            <button tabIndex={0} className="btn btn-ghost btn-square btn-xs">
                              <Cog6ToothIcon className="h-3 w-3" />
                            </button>
                            <ul
                              tabIndex={0}
                              className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-40"
                            >
                              <li>
                                <a>
                                  <PencilIcon className="h-3 w-3" />
                                  Edit
                                </a>
                              </li>
                              <li>
                                <a>
                                  <DocumentDuplicateIcon className="h-3 w-3" />
                                  Duplicate
                                </a>
                              </li>
                              <li>
                                <a className="text-error">
                                  <TrashIcon className="h-3 w-3" />
                                  Delete
                                </a>
                              </li>
                            </ul>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : activeTab === 'storage' ? (
          <>
            {/* Storage Management */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-semibold">Storage Management</h2>
                <button
                  onClick={() => setShowAddStorage(true)}
                  className="btn btn-primary btn-sm gap-2"
                >
                  <PlusIcon className="h-4 w-4" />
                  Add Storage Item
                </button>
              </div>

              {/* Info Card */}
              <div className="card bg-info/10 border border-info/30 mb-6">
                <div className="card-body p-4">
                  <h3 className="font-semibold text-info mb-2">💡 Storage Use Cases</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                    <div>
                      <div className="font-medium text-info mb-1">Development Settings</div>
                      <div className="text-info/80 text-xs space-y-1">
                        • Feature flags & debug modes
                        <br />• API endpoints & mock data
                        <br />• Build timestamps & versions
                      </div>
                    </div>
                    <div>
                      <div className="font-medium text-info mb-1">UI Preferences</div>
                      <div className="text-info/80 text-xs space-y-1">
                        • Theme & layout settings
                        <br />• Sidebar & panel states
                        <br />• User interface toggles
                      </div>
                    </div>
                  </div>
                  <div className="text-xs text-info/70 mt-2">
                    <strong>Note:</strong> For user authentication tokens, use Storage Profiles with
                    URL-specific patterns.
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="table table-zebra">
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Key</th>
                      <th>Value</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mockStorage.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <span
                            className={`badge badge-sm ${
                              item.type === 'localStorage'
                                ? 'badge-primary'
                                : item.type === 'sessionStorage'
                                  ? 'badge-secondary'
                                  : 'badge-accent'
                            }`}
                          >
                            {item.type}
                          </span>
                        </td>
                        <td className="font-mono text-sm">{item.key}</td>
                        <td className="font-mono text-xs max-w-xs truncate">{item.value}</td>
                        <td>
                          <div className="flex gap-1">
                            <button
                              onClick={() => copyToClipboard(item.value)}
                              className="btn btn-ghost btn-square btn-xs"
                              title="Copy value"
                            >
                              <ClipboardDocumentIcon className="h-3 w-3" />
                            </button>
                            <button className="btn btn-ghost btn-square btn-xs" title="Edit">
                              <PencilIcon className="h-3 w-3" />
                            </button>
                            <button
                              className="btn btn-ghost btn-square btn-xs text-error"
                              title="Delete"
                            >
                              <TrashIcon className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Storage Profiles */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-semibold">Storage Profiles</h2>
                <button
                  onClick={() => setShowAddProfile(true)}
                  className="btn btn-primary btn-sm gap-2"
                >
                  <PlusIcon className="h-4 w-4" />
                  New Profile
                </button>
              </div>

              <div className="space-y-4">
                {mockStorageProfiles.map((profile) => (
                  <div key={profile.id} className="card bg-base-200 shadow-sm">
                    <div className="card-body p-4">
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <h3 className="font-semibold">{profile.name}</h3>
                            <span
                              className={`badge badge-sm ${profile.autoApply ? 'badge-success' : 'badge-outline'}`}
                            >
                              {profile.autoApply ? 'Auto-apply' : 'Manual'}
                            </span>
                          </div>

                          <p className="text-sm text-base-content/70 mb-2">{profile.description}</p>

                          <div className="text-sm text-base-content/60 mb-3">
                            <span className="font-mono bg-base-300 px-2 py-1 rounded text-xs">
                              {profile.urlPattern}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="text-xs text-base-content/50">
                              {profile.storageItems.length} storage item
                              {profile.storageItems.length !== 1 ? 's' : ''}
                            </span>
                            {profile.storageItems.map((item, idx) => (
                              <span key={idx} className="badge badge-xs badge-outline">
                                {item.key}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => setSelectedProfile(profile.id)}
                            className="btn btn-ghost btn-square btn-xs"
                            title="View details"
                          >
                            <EyeIcon className="h-3 w-3" />
                          </button>
                          <div className="dropdown dropdown-end">
                            <button tabIndex={0} className="btn btn-ghost btn-square btn-xs">
                              <Cog6ToothIcon className="h-3 w-3" />
                            </button>
                            <ul
                              tabIndex={0}
                              className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-40"
                            >
                              <li>
                                <a>
                                  <PencilIcon className="h-3 w-3" />
                                  Edit
                                </a>
                              </li>
                              <li>
                                <a>
                                  <DocumentDuplicateIcon className="h-3 w-3" />
                                  Duplicate
                                </a>
                              </li>
                              <li>
                                <a className="text-error">
                                  <TrashIcon className="h-3 w-3" />
                                  Delete
                                </a>
                              </li>
                            </ul>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </main>

      {/* Add Path Modal */}
      {showAddPath && (
        <div className="modal modal-open">
          <div className="modal-box max-w-2xl">
            <div className="flex justify-between items-center mb-6">
              <h3 className="font-bold text-lg">Add Development Path</h3>
              <button
                className="btn btn-sm btn-circle btn-ghost"
                onClick={() => setShowAddPath(false)}
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="label">
                  <span className="label-text font-medium">Name</span>
                </label>
                <input
                  type="text"
                  className="input input-bordered w-full"
                  placeholder="Dashboard"
                  value={newPath.name}
                  onChange={(e) => setNewPath((prev) => ({ ...prev, name: e.target.value }))}
                />
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Path</span>
                </label>
                <input
                  type="text"
                  className="input input-bordered w-full"
                  placeholder="http://localhost:3000/"
                  value={newPath.path}
                  onChange={(e) => setNewPath((prev) => ({ ...prev, path: e.target.value }))}
                />
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Tags</span>
                </label>
                <input
                  type="text"
                  className="input input-bordered w-full"
                  placeholder="Add tags..."
                />
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Query Parameters</span>
                  <button
                    onClick={() => setNewPath((prev) => ({ ...prev, queryParams: {} }))}
                    className="label-text-alt text-error cursor-pointer"
                  >
                    Clear All
                  </button>
                </label>

                {Object.entries(newPath.queryParams).map(([key, value]) => (
                  <div key={key} className="flex items-center gap-2 mb-2">
                    <input
                      type="text"
                      className="input input-bordered input-sm flex-1"
                      value={key}
                      readOnly
                    />
                    <span>=</span>
                    <input
                      type="text"
                      className="input input-bordered input-sm flex-1"
                      value={value}
                      readOnly
                    />
                    <button
                      onClick={() => removeQueryParam(key)}
                      className="btn btn-ghost btn-square btn-sm text-error"
                    >
                      <XMarkIcon className="h-3 w-3" />
                    </button>
                  </div>
                ))}

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    className="input input-bordered input-sm flex-1"
                    placeholder="New key"
                    value={tempQueryKey}
                    onChange={(e) => setTempQueryKey(e.target.value)}
                  />
                  <span>=</span>
                  <input
                    type="text"
                    className="input input-bordered input-sm flex-1"
                    placeholder="New value"
                    value={tempQueryValue}
                    onChange={(e) => setTempQueryValue(e.target.value)}
                  />
                  <button
                    onClick={addQueryParam}
                    className="btn btn-primary btn-sm"
                    disabled={!tempQueryKey || !tempQueryValue}
                  >
                    <PlusIcon className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Storage Profile</span>
                </label>
                <select
                  className="select select-bordered w-full"
                  value={newPath.storageProfile}
                  onChange={(e) =>
                    setNewPath((prev) => ({ ...prev, storageProfile: e.target.value }))
                  }
                >
                  <option value="">No storage profile</option>
                  {mockStorageProfiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name} - {profile.urlPattern}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="modal-action">
              <button
                className="btn btn-primary"
                onClick={handleCreatePath}
                disabled={!newPath.name || !newPath.path}
              >
                Add Path
              </button>
              <button className="btn" onClick={() => setShowAddPath(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Storage Modal */}
      {showAddStorage && (
        <div className="modal modal-open">
          <div className="modal-box">
            <div className="flex justify-between items-center mb-6">
              <h3 className="font-bold text-lg">Add Storage Item</h3>
              <button
                className="btn btn-sm btn-circle btn-ghost"
                onClick={() => setShowAddStorage(false)}
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="label">
                  <span className="label-text font-medium">Type</span>
                </label>
                <select
                  className="select select-bordered w-full"
                  value={newStorage.type}
                  onChange={(e) =>
                    setNewStorage((prev) => ({ ...prev, type: e.target.value as any }))
                  }
                >
                  <option value="localStorage">localStorage</option>
                  <option value="sessionStorage">sessionStorage</option>
                </select>
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Key</span>
                </label>
                <input
                  type="text"
                  className="input input-bordered w-full"
                  placeholder="auth_token"
                  value={newStorage.key}
                  onChange={(e) => setNewStorage((prev) => ({ ...prev, key: e.target.value }))}
                />
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Value</span>
                </label>
                <textarea
                  className="textarea textarea-bordered w-full"
                  placeholder="Enter value..."
                  rows={4}
                  value={newStorage.value}
                  onChange={(e) => setNewStorage((prev) => ({ ...prev, value: e.target.value }))}
                />
              </div>
            </div>

            <div className="modal-action">
              <button
                className="btn btn-primary"
                onClick={handleCreateStorage}
                disabled={!newStorage.key || !newStorage.value}
              >
                Add Storage Item
              </button>
              <button className="btn" onClick={() => setShowAddStorage(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Storage Profile Modal */}
      {showAddProfile && (
        <div className="modal modal-open">
          <div className="modal-box">
            <div className="flex justify-between items-center mb-6">
              <h3 className="font-bold text-lg">Create Storage Profile</h3>
              <button
                className="btn btn-sm btn-circle btn-ghost"
                onClick={() => setShowAddProfile(false)}
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="label">
                  <span className="label-text font-medium">Profile Name</span>
                </label>
                <input
                  type="text"
                  className="input input-bordered w-full"
                  placeholder="Authenticated User"
                  value={newProfile.name}
                  onChange={(e) => setNewProfile((prev) => ({ ...prev, name: e.target.value }))}
                />
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">Description</span>
                </label>
                <textarea
                  className="textarea textarea-bordered w-full"
                  placeholder="Profile description..."
                  rows={3}
                  value={newProfile.description}
                  onChange={(e) =>
                    setNewProfile((prev) => ({ ...prev, description: e.target.value }))
                  }
                />
              </div>

              <div>
                <label className="label">
                  <span className="label-text font-medium">URL Pattern</span>
                </label>
                <input
                  type="text"
                  className="input input-bordered w-full"
                  placeholder="localhost:3000 or example.com"
                  value={newProfile.urlPattern}
                  onChange={(e) =>
                    setNewProfile((prev) => ({ ...prev, urlPattern: e.target.value }))
                  }
                />
                <div className="text-xs text-base-content/60 mt-1">
                  Specify the URL pattern this profile should apply to
                </div>
              </div>

              <div className="form-control">
                <label className="label cursor-pointer">
                  <span className="label-text font-medium">Auto-apply</span>
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={newProfile.autoApply}
                    onChange={(e) =>
                      setNewProfile((prev) => ({ ...prev, autoApply: e.target.checked }))
                    }
                  />
                </label>
                <div className="text-xs text-base-content/60">
                  Automatically apply this profile when matching URLs are accessed
                </div>
              </div>
            </div>

            <div className="modal-action">
              <button
                className="btn btn-primary"
                onClick={handleCreateProfile}
                disabled={!newProfile.name || !newProfile.urlPattern}
              >
                Create Profile
              </button>
              <button className="btn" onClick={() => setShowAddProfile(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
