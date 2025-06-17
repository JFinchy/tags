'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeftIcon, PlusIcon, TagIcon, Squares2X2Icon, ListBulletIcon, TableCellsIcon, ClockIcon, StarIcon, BookmarkIcon } from '@heroicons/react/24/outline';

interface Tab {
  id: string;
  name: string;
  icon: string;
  dataUsage: string;
  iconBg?: string;
}

interface Workspace {
  id: string;
  name: string;
  dataUsage: string;
  isSelected?: boolean;
}

const mockWorkspaces: Workspace[] = [
  { id: '1', name: 'Notion', dataUsage: '48.8 MB' },
  { id: '2', name: 'Netflix', dataUsage: '195.3 MB' },
  { id: '3', name: 'Workflow Tool', dataUsage: '30.5 MB' }
];

const mockAvailableTabs: Tab[] = [
  { id: '1', name: 'GitHub', icon: '🐙', dataUsage: '24.4 MB', iconBg: 'bg-gray-900' },
  { id: '2', name: 'Figma', icon: '🎨', dataUsage: '97.7 MB', iconBg: 'bg-purple-600' },
  { id: '3', name: 'Twitter', icon: '🐦', dataUsage: '73.2 MB', iconBg: 'bg-blue-500' },
  { id: '4', name: 'Notion', icon: 'N', dataUsage: '48.8 MB', iconBg: 'bg-gray-800' },
  { id: '5', name: 'Favorite Blog', icon: '📄', dataUsage: '14.3 MB', iconBg: 'bg-green-600' },
  { id: '6', name: 'Reference Docs', icon: '📚', dataUsage: '21.0 MB', iconBg: 'bg-blue-600' }
];

type TabFilter = 'Active' | 'History' | 'Popular' | 'Bookmarks';

export default function WorkspaceManagerPage() {
  const [selectedWorkspace, setSelectedWorkspace] = useState('Personal');
  const [activeTab, setActiveTab] = useState<'Workspaces' | 'Workspace Settings'>('Workspaces');
  const [tabFilter, setTabFilter] = useState<TabFilter>('Active');
  const [selectedTabs, setSelectedTabs] = useState<string[]>([]);
  
  // Workspace settings state
  const [workspaceSettings, setWorkspaceSettings] = useState({
    name: 'Personal',
    description: 'My personal workspace for browsing and productivity',
    autoSuspend: true,
    suspendAfter: 30,
    autoTag: true,
    syncAcrossDevices: false,
    memoryThreshold: 75,
    maxTabs: 50,
    notifications: {
      memoryWarning: true,
      tabLimit: true,
      autoSuspend: false
    }
  });

  const toggleTabSelection = (tabId: string) => {
    setSelectedTabs(prev => 
      prev.includes(tabId) 
        ? prev.filter(id => id !== tabId)
        : [...prev, tabId]
    );
  };

  const getFilteredTabs = () => {
    switch (tabFilter) {
      case 'Bookmarks':
        return mockAvailableTabs.slice(4, 6);
      default:
        return mockAvailableTabs.slice(0, 4);
    }
  };

  const getFilterIcon = (filter: TabFilter) => {
    switch (filter) {
      case 'Active':
        return <div className="w-4 h-4 rounded-full bg-success"></div>;
      case 'History':
        return <ClockIcon className="w-4 h-4" />;
      case 'Popular':
        return <StarIcon className="w-4 h-4" />;
      case 'Bookmarks':
        return <BookmarkIcon className="w-4 h-4" />;
    }
  };

  return (
    <div className="min-h-screen bg-base-100">
      {/* Header */}
      <header className="p-6 border-b border-base-300">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-4">
            <Link href="/website-search" className="btn btn-ghost btn-square btn-sm">
              <ArrowLeftIcon className="h-4 w-4" />
            </Link>
            <span className="text-sm text-base-content/70">Back to Search</span>
          </div>
          <h1 className="text-2xl font-bold">Workspace Manager</h1>
          <Link href="/tag-manager" className="btn btn-ghost btn-square btn-sm" title="Tag Manager">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
            </svg>
          </Link>
        </div>

        {/* Tab Navigation */}
        <div className="flex gap-1">
          <button
            onClick={() => setActiveTab('Workspaces')}
            className={`px-6 py-3 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'Workspaces' 
                ? 'bg-primary text-primary-content' 
                : 'bg-base-200 text-base-content hover:bg-base-300'
            }`}
          >
            Workspaces
          </button>
          <button
            onClick={() => setActiveTab('Workspace Settings')}
            className={`px-6 py-3 rounded-lg text-sm font-medium transition-colors ${
              activeTab === 'Workspace Settings' 
                ? 'bg-primary text-primary-content' 
                : 'bg-base-200 text-base-content/50 hover:bg-base-300'
            }`}
          >
            Workspace Settings
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="p-6">
        {activeTab === 'Workspaces' ? (
          <>
            {/* Workspace Section */}
            <div className="mb-8">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-semibold">{selectedWorkspace}</h2>
                <div className="flex items-center gap-2">
                  <button className="btn btn-outline btn-sm gap-2">
                    <PlusIcon className="h-4 w-4" />
                    Add Tab
                  </button>
                  <button className="btn btn-outline btn-sm gap-2">
                    <TagIcon className="h-4 w-4" />
                    Auto-tag
                  </button>
                  <div className="flex items-center gap-1 ml-2">
                    <button className="btn btn-ghost btn-square btn-sm">
                      <Squares2X2Icon className="h-4 w-4" />
                    </button>
                    <button className="btn btn-ghost btn-square btn-sm">
                      <ListBulletIcon className="h-4 w-4" />
                    </button>
                    <button className="btn btn-ghost btn-square btn-sm">
                      <TableCellsIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Current Workspace Items */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
                {mockWorkspaces.map((workspace) => (
                  <div key={workspace.id} className="card bg-base-200 shadow-sm">
                    <div className="card-body p-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <input 
                            type="checkbox" 
                            className="checkbox checkbox-sm"
                            checked={selectedTabs.includes(workspace.id)}
                            onChange={() => toggleTabSelection(workspace.id)}
                          />
                          <div>
                            <h3 className="font-medium">{workspace.name}</h3>
                            <span className="text-sm text-base-content/70">{workspace.dataUsage}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Available Tabs Section */}
            <div>
              <h2 className="text-xl font-semibold mb-4">Available Tabs</h2>

              {/* Filter Tabs */}
              <div className="flex gap-1 mb-6">
                {(['Active', 'History', 'Popular', 'Bookmarks'] as TabFilter[]).map((filter) => (
                  <button
                    key={filter}
                    onClick={() => setTabFilter(filter)}
                    className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                      tabFilter === filter
                        ? 'bg-base-300 text-base-content'
                        : 'text-base-content/70 hover:bg-base-200'
                    }`}
                  >
                    {getFilterIcon(filter)}
                    {filter}
                  </button>
                ))}
              </div>

              {/* Available Tabs Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {getFilteredTabs().map((tab) => (
                  <div key={tab.id} className="card bg-base-200 shadow-sm hover:shadow-md transition-shadow">
                    <div className="card-body p-4">
                      <div className="flex items-start justify-between mb-3">
                        <div className={`w-10 h-10 rounded-lg flex items-center justify-center text-white text-sm font-bold ${tab.iconBg || 'bg-gray-600'}`}>
                          {tab.icon}
                        </div>
                        <button className="btn btn-circle btn-xs btn-outline">
                          <PlusIcon className="h-3 w-3" />
                        </button>
                      </div>
                      <div>
                        <h3 className="font-medium text-sm mb-1">{tab.name}</h3>
                        <span className="text-xs text-base-content/70">{tab.dataUsage}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* No Results for certain filters */}
              {tabFilter === 'History' && (
                <div className="text-center py-8">
                  <div className="text-base-content/50">No history available</div>
                </div>
              )}
            </div>
          </>
        ) : (
          /* Workspace Settings Section */
          <div className="max-w-4xl mx-auto">
            <div className="mb-8">
              <h2 className="text-2xl font-bold mb-2">Workspace Settings</h2>
              <p className="text-base-content/70">Configure your workspace preferences and behavior</p>
            </div>

            <div className="space-y-8">
              {/* General Settings */}
              <div className="card bg-base-200 shadow-sm">
                <div className="card-body">
                  <h3 className="text-lg font-semibold mb-4">General</h3>
                  
                  <div className="space-y-4">
                    <div>
                      <label className="label">
                        <span className="label-text font-medium">Workspace Name</span>
                      </label>
                      <input 
                        type="text" 
                        className="input input-bordered w-full max-w-xs" 
                        value={workspaceSettings.name}
                        onChange={(e) => setWorkspaceSettings(prev => ({ ...prev, name: e.target.value }))}
                      />
                    </div>
                    
                    <div>
                      <label className="label">
                        <span className="label-text font-medium">Description</span>
                      </label>
                      <textarea 
                        className="textarea textarea-bordered w-full max-w-md" 
                        rows={3}
                        value={workspaceSettings.description}
                        onChange={(e) => setWorkspaceSettings(prev => ({ ...prev, description: e.target.value }))}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Performance Settings */}
              <div className="card bg-base-200 shadow-sm">
                <div className="card-body">
                  <h3 className="text-lg font-semibold mb-4">Performance</h3>
                  
                  <div className="space-y-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-medium">Auto-suspend inactive tabs</div>
                        <div className="text-sm text-base-content/70">Automatically suspend tabs to save memory</div>
                      </div>
                      <input 
                        type="checkbox" 
                        className="toggle toggle-primary" 
                        checked={workspaceSettings.autoSuspend}
                        onChange={(e) => setWorkspaceSettings(prev => ({ ...prev, autoSuspend: e.target.checked }))}
                      />
                    </div>

                    {workspaceSettings.autoSuspend && (
                      <div>
                        <label className="label">
                          <span className="label-text font-medium">Suspend after (minutes)</span>
                        </label>
                        <input 
                          type="range" 
                          min="5" 
                          max="120" 
                          step="5"
                          className="range range-primary" 
                          value={workspaceSettings.suspendAfter}
                          onChange={(e) => setWorkspaceSettings(prev => ({ ...prev, suspendAfter: parseInt(e.target.value) }))}
                        />
                        <div className="w-full flex justify-between text-xs px-2">
                          <span>5 min</span>
                          <span className="font-medium">{workspaceSettings.suspendAfter} min</span>
                          <span>2 hours</span>
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="label">
                        <span className="label-text font-medium">Memory threshold</span>
                        <span className="label-text-alt">{workspaceSettings.memoryThreshold}%</span>
                      </label>
                      <input 
                        type="range" 
                        min="50" 
                        max="95" 
                        step="5"
                        className="range range-warning" 
                        value={workspaceSettings.memoryThreshold}
                        onChange={(e) => setWorkspaceSettings(prev => ({ ...prev, memoryThreshold: parseInt(e.target.value) }))}
                      />
                      <div className="text-sm text-base-content/70 mt-1">
                        Warn when memory usage exceeds this threshold
                      </div>
                    </div>

                    <div>
                      <label className="label">
                        <span className="label-text font-medium">Maximum tabs per workspace</span>
                      </label>
                      <select 
                        className="select select-bordered w-full max-w-xs"
                        value={workspaceSettings.maxTabs}
                        onChange={(e) => setWorkspaceSettings(prev => ({ ...prev, maxTabs: parseInt(e.target.value) }))}
                      >
                        <option value={25}>25 tabs</option>
                        <option value={50}>50 tabs</option>
                        <option value={100}>100 tabs</option>
                        <option value={0}>Unlimited</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>

              {/* Automation Settings */}
              <div className="card bg-base-200 shadow-sm">
                <div className="card-body">
                  <h3 className="text-lg font-semibold mb-4">Automation</h3>
                  
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-medium">Auto-tag new tabs</div>
                        <div className="text-sm text-base-content/70">Automatically apply tags based on domain patterns</div>
                      </div>
                      <input 
                        type="checkbox" 
                        className="toggle toggle-primary" 
                        checked={workspaceSettings.autoTag}
                        onChange={(e) => setWorkspaceSettings(prev => ({ ...prev, autoTag: e.target.checked }))}
                      />
                    </div>

                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-medium">Sync across devices</div>
                        <div className="text-sm text-base-content/70">Keep workspace synchronized across all your devices</div>
                      </div>
                      <input 
                        type="checkbox" 
                        className="toggle toggle-primary" 
                        checked={workspaceSettings.syncAcrossDevices}
                        onChange={(e) => setWorkspaceSettings(prev => ({ ...prev, syncAcrossDevices: e.target.checked }))}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Notification Settings */}
              <div className="card bg-base-200 shadow-sm">
                <div className="card-body">
                  <h3 className="text-lg font-semibold mb-4">Notifications</h3>
                  
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-medium">Memory usage warnings</div>
                        <div className="text-sm text-base-content/70">Get notified when memory usage is high</div>
                      </div>
                      <input 
                        type="checkbox" 
                        className="toggle toggle-primary" 
                        checked={workspaceSettings.notifications.memoryWarning}
                        onChange={(e) => setWorkspaceSettings(prev => ({ 
                          ...prev, 
                          notifications: { ...prev.notifications, memoryWarning: e.target.checked }
                        }))}
                      />
                    </div>

                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-medium">Tab limit notifications</div>
                        <div className="text-sm text-base-content/70">Alert when approaching maximum tab limit</div>
                      </div>
                      <input 
                        type="checkbox" 
                        className="toggle toggle-primary" 
                        checked={workspaceSettings.notifications.tabLimit}
                        onChange={(e) => setWorkspaceSettings(prev => ({ 
                          ...prev, 
                          notifications: { ...prev.notifications, tabLimit: e.target.checked }
                        }))}
                      />
                    </div>

                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-medium">Auto-suspend notifications</div>
                        <div className="text-sm text-base-content/70">Show notifications when tabs are auto-suspended</div>
                      </div>
                      <input 
                        type="checkbox" 
                        className="toggle toggle-primary" 
                        checked={workspaceSettings.notifications.autoSuspend}
                        onChange={(e) => setWorkspaceSettings(prev => ({ 
                          ...prev, 
                          notifications: { ...prev.notifications, autoSuspend: e.target.checked }
                        }))}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-4">
                <button className="btn btn-primary">
                  Save Changes
                </button>
                <button className="btn btn-outline">
                  Reset to Defaults
                </button>
                <button className="btn btn-error btn-outline">
                  Delete Workspace
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}