'use client';

import { useState } from 'react';
import { 
  XMarkIcon,
  PlusIcon,
  Cog6ToothIcon,
  TrashIcon,
  PencilIcon,
  DocumentDuplicateIcon,
  PauseIcon,
  PlayIcon,
  ArrowsRightLeftIcon,
  EyeIcon,
  ClipboardDocumentIcon
} from '@heroicons/react/24/outline';

interface Tab {
  id: string;
  name: string;
  url: string;
  icon: string;
  workspace: string;
  status: 'active' | 'suspended';
  lastAccessed: string;
  memoryUsage: string;
  tags: string[];
  isPinned: boolean;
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

interface WorkspaceManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaces?: Workspace[];
  onWorkspaceAction?: (action: string, workspaceId: string) => void;
}

const mockWorkspaces: Workspace[] = [
  {
    id: '1',
    name: 'Work',
    icon: '💼',
    color: 'border-blue-500',
    tabCount: 8,
    activeTabCount: 5,
    suspendedTabCount: 3,
    status: 'mixed',
    tabs: []
  },
  {
    id: '2', 
    name: 'Personal',
    icon: '🏠',
    color: 'border-green-500',
    tabCount: 12,
    activeTabCount: 12,
    suspendedTabCount: 0,
    status: 'active',
    tabs: []
  },
  {
    id: '3',
    name: 'Learning',
    icon: '📚',
    color: 'border-purple-500',
    tabCount: 6,
    activeTabCount: 0,
    suspendedTabCount: 6,
    status: 'suspended',
    tabs: []
  }
];

export default function WorkspaceManagerModal({ 
  isOpen, 
  onClose, 
  workspaces = mockWorkspaces,
  onWorkspaceAction 
}: WorkspaceManagerModalProps) {
  const [expandedWorkspace, setExpandedWorkspace] = useState<string | null>(null);
  const [showTabMover, setShowTabMover] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [selectedTabs, setSelectedTabs] = useState<string[]>([]);

  const handleWorkspaceAction = (action: string, workspaceId: string) => {
    if (onWorkspaceAction) {
      onWorkspaceAction(action, workspaceId);
    } else {
      console.log(`${action} workspace:`, workspaceId);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active': return 'border-success';
      case 'mixed': return 'border-warning';
      case 'suspended': return 'border-base-300';
      default: return 'border-base-300';
    }
  };

  const getStatusBadge = (status: string, activeCount: number, suspendedCount: number) => {
    switch (status) {
      case 'active':
        return <span className="badge badge-success badge-sm">All Active</span>;
      case 'mixed':
        return (
          <div className="flex gap-1">
            <span className="badge badge-success badge-xs">{activeCount} active</span>
            <span className="badge badge-warning badge-xs">{suspendedCount} suspended</span>
          </div>
        );
      case 'suspended':
        return <span className="badge badge-outline badge-sm">All Suspended</span>;
      default:
        return null;
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal modal-open">
      <div className="modal-box max-w-4xl max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold">Workspace Manager</h1>
            <p className="text-sm text-base-content/70">
              {workspaces.length} workspaces • {workspaces.reduce((sum, w) => sum + w.tabCount, 0)} total tabs
            </p>
          </div>
          
          <div className="flex items-center gap-2">
            <button 
              onClick={() => setShowTabMover(!showTabMover)}
              className={`btn btn-sm ${showTabMover ? 'btn-primary' : 'btn-outline'}`}
            >
              <ArrowsRightLeftIcon className="h-4 w-4" />
              Tab Mover
            </button>
            
            <button 
              onClick={() => setShowSettings(true)}
              className="btn btn-ghost btn-square btn-sm"
            >
              <Cog6ToothIcon className="h-4 w-4" />
            </button>
            
            <button 
              onClick={onClose}
              className="btn btn-ghost btn-square btn-sm"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="max-h-[calc(90vh-200px)] overflow-y-auto">
          {showTabMover ? (
            <div className="space-y-4">
              <div className="alert alert-info">
                <ArrowsRightLeftIcon className="h-5 w-5" />
                <span>Tab Mover Mode: Select tabs and choose destination workspace</span>
              </div>
              
              <div className="text-center py-8 text-base-content/50">
                Tab Mover interface would be implemented here with source/destination workspace selection
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {workspaces.map((workspace) => (
                <div 
                  key={workspace.id} 
                  className={`card bg-base-200 shadow-sm border-l-4 ${workspace.color} ${getStatusColor(workspace.status)}`}
                >
                  <div className="card-body p-4">
                    <div className="flex items-start justify-between mb-3">
                      <div className="flex items-center gap-3">
                        <div className="text-2xl">{workspace.icon}</div>
                        <div>
                          <h3 className="font-semibold text-lg">{workspace.name}</h3>
                          <div className="text-sm text-base-content/70">
                            {workspace.tabCount} tab{workspace.tabCount !== 1 ? 's' : ''}
                          </div>
                        </div>
                      </div>
                      
                      <div className="dropdown dropdown-end">
                        <button tabIndex={0} className="btn btn-ghost btn-square btn-sm">
                          <Cog6ToothIcon className="h-4 w-4" />
                        </button>
                        <ul tabIndex={0} className="dropdown-content z-[1] menu p-2 shadow bg-base-100 rounded-box w-52">
                          <li><a onClick={() => handleWorkspaceAction('activate', workspace.id)}>
                            <PlayIcon className="h-4 w-4" />
                            Activate All Tabs
                          </a></li>
                          <li><a onClick={() => handleWorkspaceAction('suspend', workspace.id)}>
                            <PauseIcon className="h-4 w-4" />
                            Suspend All Tabs
                          </a></li>
                          <li><a onClick={() => handleWorkspaceAction('edit', workspace.id)}>
                            <PencilIcon className="h-4 w-4" />
                            Edit Workspace
                          </a></li>
                          <li><a onClick={() => handleWorkspaceAction('duplicate', workspace.id)}>
                            <DocumentDuplicateIcon className="h-4 w-4" />
                            Duplicate
                          </a></li>
                          <li><a onClick={() => handleWorkspaceAction('delete', workspace.id)} className="text-error">
                            <TrashIcon className="h-4 w-4" />
                            Delete Workspace
                          </a></li>
                        </ul>
                      </div>
                    </div>
                    
                    <div className="mb-3">
                      {getStatusBadge(workspace.status, workspace.activeTabCount, workspace.suspendedTabCount)}
                    </div>
                    
                    <div className="flex gap-2">
                      <button 
                        onClick={() => setExpandedWorkspace(expandedWorkspace === workspace.id ? null : workspace.id)}
                        className="btn btn-primary btn-sm flex-1"
                      >
                        <EyeIcon className="h-4 w-4" />
                        {expandedWorkspace === workspace.id ? 'Hide' : 'View'} Tabs
                      </button>
                      
                      <button 
                        onClick={() => handleWorkspaceAction('switch', workspace.id)}
                        className="btn btn-outline btn-sm"
                      >
                        Switch
                      </button>
                    </div>
                    
                    {expandedWorkspace === workspace.id && (
                      <div className="mt-4 pt-4 border-t border-base-300">
                        <div className="text-center py-4 text-sm text-base-content/50">
                          Tab previews would be displayed here
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Settings Modal */}
        {showSettings && (
          <div className="modal modal-open">
            <div className="modal-box">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-lg">Workspace Settings</h3>
                <button 
                  onClick={() => setShowSettings(false)}
                  className="btn btn-ghost btn-square btn-sm"
                >
                  <XMarkIcon className="h-4 w-4" />
                </button>
              </div>
              
              <div className="space-y-4">
                <div className="form-control">
                  <label className="label cursor-pointer">
                    <span className="label-text">Auto-suspend inactive tabs</span>
                    <input type="checkbox" className="toggle" defaultChecked />
                  </label>
                </div>
                
                <div className="form-control">
                  <label className="label cursor-pointer">
                    <span className="label-text">Show memory usage</span>
                    <input type="checkbox" className="toggle" defaultChecked />
                  </label>
                </div>
                
                <div className="form-control">
                  <label className="label cursor-pointer">
                    <span className="label-text">Group by workspace</span>
                    <input type="checkbox" className="toggle" defaultChecked />
                  </label>
                </div>
              </div>
              
              <div className="modal-action">
                <button className="btn btn-primary">Save Settings</button>
                <button 
                  onClick={() => setShowSettings(false)}
                  className="btn"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}