'use client';

import { useState } from 'react';
import { 
  XMarkIcon,
  PlusIcon,
  Cog6ToothIcon,
  TrashIcon,
  PencilIcon,
  DocumentDuplicateIcon,
  CodeBracketIcon,
  FolderIcon,
  GlobeAltIcon,
  KeyIcon,
  CircleStackIcon,
  ClipboardDocumentIcon,
  EyeIcon
} from '@heroicons/react/24/outline';

interface DeveloperPath {
  id: string;
  name: string;
  path: string;
  tags: string[];
  status: 'active' | 'inactive';
  type: 'local' | 'remote';
  queryParams: Record<string, string>;
  storageProfile?: string;
}

interface StorageItem {
  id: string;
  type: 'localStorage' | 'sessionStorage' | 'cookies';
  key: string;
  value: string;
  domain?: string;
  pathId?: string;
}

interface StorageProfile {
  id: string;
  name: string;
  description: string;
  urlPattern: string;
  storageItems: StorageItem[];
  autoApply: boolean;
}

interface DeveloperModeModalProps {
  isOpen: boolean;
  onClose: () => void;
  paths?: DeveloperPath[];
  storageItems?: StorageItem[];
  storageProfiles?: StorageProfile[];
  onPathAction?: (action: string, pathId: string) => void;
  onStorageAction?: (action: string, itemId: string) => void;
  onProfileAction?: (action: string, profileId: string) => void;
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
        domain: 'localhost:3000'
      },
      {
        id: 'auth-2',
        type: 'localStorage',
        key: 'user_id',
        value: 'user_123',
        domain: 'localhost:3000'
      }
    ]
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
        domain: 'localhost:3000'
      },
      {
        id: 'admin-2',
        type: 'localStorage',
        key: 'debug_mode',
        value: 'true',
        domain: 'localhost:3000'
      }
    ]
  }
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
    storageProfile: 'auth-profile'
  },
  {
    id: '2',
    name: 'Products Admin',
    path: 'http://localhost:3000/admin/products',
    tags: ['Admin', 'Local'],
    status: 'inactive',
    type: 'local',
    queryParams: { sort: 'name' },
    storageProfile: 'admin-profile'
  },
  {
    id: '3',
    name: 'User Profile',
    path: 'http://localhost:3000/profile',
    tags: ['User', 'Local'],
    status: 'active',
    type: 'local',
    queryParams: {},
    storageProfile: 'auth-profile'
  }
];

const mockStorage: StorageItem[] = [
  {
    id: '1',
    type: 'localStorage',
    key: 'debug_mode',
    value: 'true',
    domain: 'localhost:3000'
  },
  {
    id: '2',
    type: 'localStorage',
    key: 'feature_flags',
    value: '{"newUI":true,"betaFeatures":false,"mockAPI":true}',
    domain: 'localhost:3000'
  },
  {
    id: '3',
    type: 'localStorage',
    key: 'theme_preference',
    value: 'dark',
    domain: 'localhost:3000'
  },
  {
    id: '4',
    type: 'sessionStorage',
    key: 'build_timestamp',
    value: '1703123456789',
    domain: 'localhost:3000'
  }
];

export default function DeveloperModeModal({ 
  isOpen, 
  onClose, 
  paths = mockPaths,
  storageItems = mockStorage,
  storageProfiles = mockStorageProfiles,
  onPathAction,
  onStorageAction,
  onProfileAction 
}: DeveloperModeModalProps) {
  const [activeTab, setActiveTab] = useState<'paths' | 'storage' | 'profiles'>('paths');
  const [showAddPath, setShowAddPath] = useState(false);
  const [showAddStorage, setShowAddStorage] = useState(false);
  const [showAddProfile, setShowAddProfile] = useState(false);
  const [baseUrl, setBaseUrl] = useState('http://localhost:3000');
  const [selectedProfile, setSelectedProfile] = useState<string | null>(null);

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  const handlePathAction = (action: string, pathId: string) => {
    if (onPathAction) {
      onPathAction(action, pathId);
    } else {
      console.log(`${action} path:`, pathId);
    }
  };

  const handleStorageAction = (action: string, itemId: string) => {
    if (onStorageAction) {
      onStorageAction(action, itemId);
    } else {
      console.log(`${action} storage item:`, itemId);
    }
  };

  const handleProfileAction = (action: string, profileId: string) => {
    if (onProfileAction) {
      onProfileAction(action, profileId);
    } else {
      console.log(`${action} profile:`, profileId);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal modal-open">
      <div className="modal-box max-w-6xl max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <CodeBracketIcon className="h-6 w-6" />
              Developer Mode
            </h1>
            <p className="text-sm text-base-content/70">Development paths and browser storage management</p>
          </div>
          
          <div className="flex items-center gap-2">
            <button 
              onClick={onClose}
              className="btn btn-ghost btn-square btn-sm"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex gap-1 mb-6">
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

        {/* Content */}
        <div className="max-h-[calc(90vh-250px)] overflow-y-auto">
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
                  {paths.map((path) => (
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
                                <span className={`badge badge-sm ${path.status === 'active' ? 'badge-success' : 'badge-outline'}`}>
                                  {path.type}
                                </span>
                                {path.storageProfile && (
                                  <span className="badge badge-secondary badge-xs">
                                    {storageProfiles.find(p => p.id === path.storageProfile)?.name}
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
                                        <span className="text-primary">{key}</span>=<span className="text-secondary">{value}</span>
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
                              <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-40">
                                <li><a onClick={() => handlePathAction('edit', path.id)}>
                                  <PencilIcon className="h-3 w-3" />
                                  Edit
                                </a></li>
                                <li><a onClick={() => handlePathAction('duplicate', path.id)}>
                                  <DocumentDuplicateIcon className="h-3 w-3" />
                                  Duplicate
                                </a></li>
                                <li><a onClick={() => handlePathAction('delete', path.id)} className="text-error">
                                  <TrashIcon className="h-3 w-3" />
                                  Delete
                                </a></li>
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
                          • Feature flags & debug modes<br/>
                          • API endpoints & mock data<br/>
                          • Build timestamps & versions
                        </div>
                      </div>
                      <div>
                        <div className="font-medium text-info mb-1">UI Preferences</div>
                        <div className="text-info/80 text-xs space-y-1">
                          • Theme & layout settings<br/>
                          • Sidebar & panel states<br/>
                          • User interface toggles
                        </div>
                      </div>
                    </div>
                    <div className="text-xs text-info/70 mt-2">
                      <strong>Note:</strong> For user authentication tokens, use Storage Profiles with URL-specific patterns.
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
                      {storageItems.map((item) => (
                        <tr key={item.id}>
                          <td>
                            <span className={`badge badge-sm ${
                              item.type === 'localStorage' ? 'badge-primary' :
                              item.type === 'sessionStorage' ? 'badge-secondary' :
                              'badge-accent'
                            }`}>
                              {item.type}
                            </span>
                          </td>
                          <td className="font-mono text-sm">{item.key}</td>
                          <td className="font-mono text-xs max-w-xs truncate">
                            {item.value}
                          </td>
                          <td>
                            <div className="flex gap-1">
                              <button 
                                onClick={() => copyToClipboard(item.value)}
                                className="btn btn-ghost btn-square btn-xs"
                                title="Copy value"
                              >
                                <ClipboardDocumentIcon className="h-3 w-3" />
                              </button>
                              <button 
                                onClick={() => handleStorageAction('edit', item.id)}
                                className="btn btn-ghost btn-square btn-xs" 
                                title="Edit"
                              >
                                <PencilIcon className="h-3 w-3" />
                              </button>
                              <button 
                                onClick={() => handleStorageAction('delete', item.id)}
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
                  {storageProfiles.map((profile) => (
                    <div key={profile.id} className="card bg-base-200 shadow-sm">
                      <div className="card-body p-4">
                        <div className="flex items-start justify-between">
                          <div className="flex-1">
                            <div className="flex items-center gap-2 mb-2">
                              <h3 className="font-semibold">{profile.name}</h3>
                              <span className={`badge badge-sm ${profile.autoApply ? 'badge-success' : 'badge-outline'}`}>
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
                                {profile.storageItems.length} storage item{profile.storageItems.length !== 1 ? 's' : ''}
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
                              <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-40">
                                <li><a onClick={() => handleProfileAction('edit', profile.id)}>
                                  <PencilIcon className="h-3 w-3" />
                                  Edit
                                </a></li>
                                <li><a onClick={() => handleProfileAction('duplicate', profile.id)}>
                                  <DocumentDuplicateIcon className="h-3 w-3" />
                                  Duplicate
                                </a></li>
                                <li><a onClick={() => handleProfileAction('delete', profile.id)} className="text-error">
                                  <TrashIcon className="h-3 w-3" />
                                  Delete
                                </a></li>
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
        </div>

        {/* Add Forms - simplified for modal */}
        {showAddPath && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
            <div className="bg-base-100 p-6 rounded-lg max-w-md w-full mx-4">
              <h3 className="font-bold text-lg mb-4">Add Development Path</h3>
              <div className="space-y-3">
                <input type="text" placeholder="Path name" className="input input-bordered w-full" />
                <input type="text" placeholder="URL" className="input input-bordered w-full" />
                <div className="flex gap-2">
                  <button 
                    onClick={() => setShowAddPath(false)}
                    className="btn btn-primary flex-1"
                  >
                    Add Path
                  </button>
                  <button 
                    onClick={() => setShowAddPath(false)}
                    className="btn flex-1"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {showAddStorage && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
            <div className="bg-base-100 p-6 rounded-lg max-w-md w-full mx-4">
              <h3 className="font-bold text-lg mb-4">Add Storage Item</h3>
              <div className="space-y-3">
                <select className="select select-bordered w-full">
                  <option>localStorage</option>
                  <option>sessionStorage</option>
                </select>
                <input type="text" placeholder="Key" className="input input-bordered w-full" />
                <textarea placeholder="Value" className="textarea textarea-bordered w-full" rows={3}></textarea>
                <div className="flex gap-2">
                  <button 
                    onClick={() => setShowAddStorage(false)}
                    className="btn btn-primary flex-1"
                  >
                    Add Item
                  </button>
                  <button 
                    onClick={() => setShowAddStorage(false)}
                    className="btn flex-1"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {showAddProfile && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
            <div className="bg-base-100 p-6 rounded-lg max-w-md w-full mx-4">
              <h3 className="font-bold text-lg mb-4">Create Storage Profile</h3>
              <div className="space-y-3">
                <input type="text" placeholder="Profile name" className="input input-bordered w-full" />
                <textarea placeholder="Description" className="textarea textarea-bordered w-full" rows={2}></textarea>
                <input type="text" placeholder="URL pattern" className="input input-bordered w-full" />
                <div className="form-control">
                  <label className="label cursor-pointer">
                    <span className="label-text">Auto-apply</span>
                    <input type="checkbox" className="checkbox" />
                  </label>
                </div>
                <div className="flex gap-2">
                  <button 
                    onClick={() => setShowAddProfile(false)}
                    className="btn btn-primary flex-1"
                  >
                    Create Profile
                  </button>
                  <button 
                    onClick={() => setShowAddProfile(false)}
                    className="btn flex-1"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}