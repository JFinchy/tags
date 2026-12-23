'use client';

import {
  AcademicCapIcon,
  ArrowLeftIcon,
  ArrowsRightLeftIcon,
  BookmarkIcon,
  BriefcaseIcon,
  ClockIcon,
  Cog6ToothIcon,
  DocumentDuplicateIcon,
  EllipsisVerticalIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  StarIcon,
  TagIcon,
  UserGroupIcon,
} from '@heroicons/react/24/outline';
import Link from 'next/link';
import { useState } from 'react';

interface Tab {
  id: string;
  name: string;
  icon: string;
  url: string;
  status: 'active' | 'suspended';
  favicon?: string;
  workspaceId: string;
}

interface Workspace {
  id: string;
  name: string;
  icon: string;
  color: string;
  tabCount: number;
  activeTabCount: number;
  suspendedTabCount: number;
  status: 'active' | 'mixed' | 'suspended';
  tabs: Tab[];
}

const mockWorkspaces: Workspace[] = [
  {
    id: '1',
    name: 'Work',
    icon: '💼',
    color: 'bg-blue-500',
    tabCount: 8,
    activeTabCount: 5,
    suspendedTabCount: 3,
    status: 'mixed',
    tabs: [
      {
        id: '1a',
        name: 'GitHub Issues',
        icon: '🐙',
        url: 'github.com/repo/issues',
        status: 'active',
        workspaceId: '1',
      },
      {
        id: '1b',
        name: 'Figma Design',
        icon: '🎨',
        url: 'figma.com/design',
        status: 'active',
        workspaceId: '1',
      },
      {
        id: '1c',
        name: 'Slack',
        icon: '💬',
        url: 'slack.com/workspace',
        status: 'suspended',
        workspaceId: '1',
      },
    ],
  },
  {
    id: '2',
    name: 'Personal',
    icon: '👤',
    color: 'bg-green-500',
    tabCount: 12,
    activeTabCount: 7,
    suspendedTabCount: 5,
    status: 'mixed',
    tabs: [
      {
        id: '2a',
        name: 'Netflix',
        icon: '🎬',
        url: 'netflix.com',
        status: 'active',
        workspaceId: '2',
      },
      {
        id: '2b',
        name: 'Reddit',
        icon: '🔴',
        url: 'reddit.com',
        status: 'suspended',
        workspaceId: '2',
      },
      {
        id: '2c',
        name: 'YouTube',
        icon: '📺',
        url: 'youtube.com',
        status: 'active',
        workspaceId: '2',
      },
    ],
  },
  {
    id: '3',
    name: 'Learning',
    icon: '📚',
    color: 'bg-purple-500',
    tabCount: 6,
    activeTabCount: 2,
    suspendedTabCount: 4,
    status: 'mixed',
    tabs: [
      {
        id: '3a',
        name: 'Coursera',
        icon: '🎓',
        url: 'coursera.org',
        status: 'active',
        workspaceId: '3',
      },
      {
        id: '3b',
        name: 'Documentation',
        icon: '📄',
        url: 'docs.example.com',
        status: 'suspended',
        workspaceId: '3',
      },
    ],
  },
];

const mockPopularTabs: Tab[] = [
  { id: 'p1', name: 'GitHub', icon: '🐙', url: 'github.com', status: 'active', workspaceId: '' },
  { id: 'p2', name: 'Gmail', icon: '📧', url: 'gmail.com', status: 'active', workspaceId: '' },
  {
    id: 'p3',
    name: 'Calendar',
    icon: '📅',
    url: 'calendar.google.com',
    status: 'active',
    workspaceId: '',
  },
  { id: 'p4', name: 'Notion', icon: '📝', url: 'notion.so', status: 'active', workspaceId: '' },
];

type ViewMode = 'workspaces' | 'tab-mover';

export default function WorkspaceManagerPage() {
  const [viewMode, setViewMode] = useState<ViewMode>('workspaces');
  const [selectedWorkspace, setSelectedWorkspace] = useState<string | null>(null);
  const [selectedTabs, setSelectedTabs] = useState<string[]>([]);
  const [showSettings, setShowSettings] = useState(false);
  const [draggedTab, setDraggedTab] = useState<string | null>(null);

  const toggleTabSelection = (tabId: string) => {
    setSelectedTabs((prev) =>
      prev.includes(tabId) ? prev.filter((id) => id !== tabId) : [...prev, tabId]
    );
  };

  const handleSuspendWorkspace = (workspaceId: string) => {
    // Suspend all tabs in workspace
    console.log('Suspending workspace:', workspaceId);
  };

  const handleActivateWorkspace = (workspaceId: string) => {
    // Activate all tabs in workspace
    console.log('Activating workspace:', workspaceId);
  };

  const getWorkspaceStatusColor = (status: string) => {
    switch (status) {
      case 'active':
        return 'border-success';
      case 'suspended':
        return 'border-base-300';
      case 'mixed':
        return 'border-warning';
      default:
        return 'border-base-300';
    }
  };

  const getWorkspaceStatusIcon = (status: string) => {
    switch (status) {
      case 'active':
        return <PlayIcon className="w-4 h-4 text-success" />;
      case 'suspended':
        return <PauseIcon className="w-4 h-4 text-base-content/50" />;
      case 'mixed':
        return <div className="w-4 h-4 rounded-full bg-warning"></div>;
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen bg-base-100">
      {/* Header */}
      <header className="p-6 border-b border-base-300">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link href="/prototype/website-search" className="btn btn-ghost btn-square btn-sm">
              <ArrowLeftIcon className="h-4 w-4" />
            </Link>
            <h1 className="text-2xl font-bold">Workspace Manager</h1>
            <Link
              href="/prototype/workspace-manager-new"
              className="badge badge-outline hover:badge-primary"
            >
              Compare to new version →
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setViewMode(viewMode === 'workspaces' ? 'tab-mover' : 'workspaces')}
              className="btn btn-outline btn-sm gap-2"
            >
              <ArrowsRightLeftIcon className="h-4 w-4" />
              {viewMode === 'workspaces' ? 'Tab Mover' : 'Workspaces'}
            </button>

            <Link
              href="/developer-mode"
              className="btn btn-ghost btn-square btn-sm"
              title="Developer Mode"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"
                />
              </svg>
            </Link>

            <button
              onClick={() => setShowSettings(!showSettings)}
              className="btn btn-ghost btn-square btn-sm"
              title="Settings"
            >
              <Cog6ToothIcon className="h-4 w-4" />
            </button>

            <Link
              href="/prototype/tag-manager"
              className="btn btn-ghost btn-square btn-sm"
              title="Tag Manager"
            >
              <TagIcon className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="p-6">
        {viewMode === 'workspaces' ? (
          <>
            {/* Workspace Gallery */}
            <div className="mb-8">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xl font-semibold">Your Workspaces</h2>
                <button className="btn btn-primary btn-sm gap-2">
                  <PlusIcon className="h-4 w-4" />
                  New Workspace
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {mockWorkspaces.map((workspace) => (
                  <div
                    key={workspace.id}
                    className={`card bg-base-200 shadow-sm hover:shadow-md transition-all cursor-pointer border-2 ${getWorkspaceStatusColor(workspace.status)}`}
                    onClick={() =>
                      setSelectedWorkspace(selectedWorkspace === workspace.id ? null : workspace.id)
                    }
                  >
                    <div className="card-body p-6">
                      {/* Workspace Header */}
                      <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-12 h-12 rounded-xl ${workspace.color} flex items-center justify-center text-2xl`}
                          >
                            {workspace.icon}
                          </div>
                          <div>
                            <h3 className="font-semibold text-lg">{workspace.name}</h3>
                            <div className="flex items-center gap-2 text-sm text-base-content/70">
                              {getWorkspaceStatusIcon(workspace.status)}
                              <span>{workspace.tabCount} tabs</span>
                            </div>
                          </div>
                        </div>

                        <div className="dropdown dropdown-end">
                          <button tabIndex={0} className="btn btn-ghost btn-square btn-sm">
                            <EllipsisVerticalIcon className="h-4 w-4" />
                          </button>
                          <ul
                            tabIndex={0}
                            className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-52"
                          >
                            <li>
                              <a onClick={() => handleActivateWorkspace(workspace.id)}>
                                <PlayIcon className="h-4 w-4" />
                                Activate All Tabs
                              </a>
                            </li>
                            <li>
                              <a onClick={() => handleSuspendWorkspace(workspace.id)}>
                                <PauseIcon className="h-4 w-4" />
                                Suspend All Tabs
                              </a>
                            </li>
                            <li>
                              <a>
                                <DocumentDuplicateIcon className="h-4 w-4" />
                                Duplicate Workspace
                              </a>
                            </li>
                            <li>
                              <a>
                                <Cog6ToothIcon className="h-4 w-4" />
                                Settings
                              </a>
                            </li>
                          </ul>
                        </div>
                      </div>

                      {/* Tab Status */}
                      <div className="flex justify-between text-sm mb-4">
                        <span className="text-success">Active: {workspace.activeTabCount}</span>
                        <span className="text-base-content/50">
                          Suspended: {workspace.suspendedTabCount}
                        </span>
                      </div>

                      {/* Tab Preview */}
                      {selectedWorkspace === workspace.id && (
                        <div className="space-y-2 max-h-40 overflow-y-auto">
                          {workspace.tabs.map((tab) => (
                            <div
                              key={tab.id}
                              className="flex items-center gap-3 p-2 rounded-lg bg-base-100"
                            >
                              <div className="text-lg">{tab.icon}</div>
                              <div className="flex-1 min-w-0">
                                <div className="font-medium text-sm truncate">{tab.name}</div>
                                <div className="text-xs text-base-content/70 truncate">
                                  {tab.url}
                                </div>
                              </div>
                              <div
                                className={`w-2 h-2 rounded-full ${tab.status === 'active' ? 'bg-success' : 'bg-base-300'}`}
                              ></div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Popular Tabs Section */}
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-semibold">Quick Add</h2>
                <div className="flex gap-1">
                  <button className="btn btn-ghost btn-sm gap-2 bg-base-200">
                    <StarIcon className="h-4 w-4" />
                    Popular
                  </button>
                  <button className="btn btn-ghost btn-sm gap-2">
                    <BookmarkIcon className="h-4 w-4" />
                    Bookmarks
                  </button>
                  <button className="btn btn-ghost btn-sm gap-2">
                    <ClockIcon className="h-4 w-4" />
                    Recent
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
                {mockPopularTabs.map((tab) => (
                  <div
                    key={tab.id}
                    className="card bg-base-200 shadow-sm hover:shadow-md transition-shadow group"
                  >
                    <div className="card-body p-4">
                      <div className="flex flex-col items-center text-center">
                        <div className="text-2xl mb-2">{tab.icon}</div>
                        <h3 className="font-medium text-sm mb-1">{tab.name}</h3>
                        <div className="text-xs text-base-content/70 mb-3 truncate w-full">
                          {tab.url}
                        </div>
                        <button className="btn btn-primary btn-xs opacity-0 group-hover:opacity-100 transition-opacity">
                          Add to Workspace
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : (
          /* Tab Mover View */
          <div>
            <div className="mb-6">
              <h2 className="text-xl font-semibold mb-2">Move Tabs Between Workspaces</h2>
              <p className="text-base-content/70">
                Drag and drop tabs between workspaces or use bulk actions
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* Source Workspace */}
              <div className="space-y-4">
                <h3 className="font-semibold">From Workspace</h3>
                <select className="select select-bordered w-full">
                  <option>Work</option>
                  <option>Personal</option>
                  <option>Learning</option>
                </select>

                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {mockWorkspaces[0].tabs.map((tab) => (
                    <div
                      key={tab.id}
                      className="flex items-center gap-3 p-3 rounded-lg bg-base-200 hover:bg-base-300 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        className="checkbox checkbox-sm"
                        checked={selectedTabs.includes(tab.id)}
                        onChange={() => toggleTabSelection(tab.id)}
                      />
                      <div className="text-lg">{tab.icon}</div>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm truncate">{tab.name}</div>
                        <div className="text-xs text-base-content/70 truncate">{tab.url}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Target Workspace */}
              <div className="space-y-4">
                <h3 className="font-semibold">To Workspace</h3>
                <select className="select select-bordered w-full">
                  <option>Personal</option>
                  <option>Work</option>
                  <option>Learning</option>
                  <option>+ New Workspace</option>
                </select>

                <div className="flex flex-col gap-2">
                  <button className="btn btn-primary btn-sm" disabled={selectedTabs.length === 0}>
                    Move {selectedTabs.length} Selected Tab{selectedTabs.length !== 1 ? 's' : ''}
                  </button>
                  <button className="btn btn-outline btn-sm" disabled={selectedTabs.length === 0}>
                    Copy {selectedTabs.length} Selected Tab{selectedTabs.length !== 1 ? 's' : ''}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Settings Modal */}
      {showSettings && (
        <div className="modal modal-open">
          <div className="modal-box max-w-4xl">
            <div className="flex justify-between items-center mb-6">
              <h3 className="font-bold text-lg">Workspace Settings</h3>
              <button
                className="btn btn-sm btn-circle btn-ghost"
                onClick={() => setShowSettings(false)}
              >
                ✕
              </button>
            </div>

            <div className="space-y-6">
              <div className="card bg-base-200">
                <div className="card-body">
                  <h4 className="font-semibold mb-4">Global Settings</h4>
                  <div className="space-y-4">
                    <div className="flex justify-between items-center">
                      <span>Auto-suspend inactive tabs</span>
                      <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                    </div>
                    <div className="flex justify-between items-center">
                      <span>Keep pinned tabs active</span>
                      <input type="checkbox" className="toggle toggle-primary" defaultChecked />
                    </div>
                    <div className="flex justify-between items-center">
                      <span>Sync workspaces across devices</span>
                      <input type="checkbox" className="toggle toggle-primary" />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="modal-action">
              <button className="btn btn-primary">Save Changes</button>
              <button className="btn" onClick={() => setShowSettings(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
