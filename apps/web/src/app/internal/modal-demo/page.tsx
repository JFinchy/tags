'use client';

import { useState } from 'react';
import { 
  WorkspaceManagerModal,
  TabSearchModal,
  TagManagerModal,
  DeveloperModeModal
} from '../../../components/modals';

export default function ModalDemoPage() {
  const [activeModal, setActiveModal] = useState<string | null>(null);

  const openModal = (modalName: string) => {
    setActiveModal(modalName);
  };

  const closeModal = () => {
    setActiveModal(null);
  };

  const handleAction = (action: string, id: string) => {
    console.log(`Action: ${action}, ID: ${id}`);
    // You can see these in browser console
  };

  const handleBulkAction = (action: string, ids: string[]) => {
    console.log(`Bulk Action: ${action}, IDs:`, ids);
  };

  return (
    <div className="min-h-screen bg-base-100 p-8">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-4xl font-bold mb-8 text-center">Modal Components Demo</h1>
        
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Workspace Manager Modal */}
          <div className="card bg-base-200 shadow-lg">
            <div className="card-body">
              <h2 className="card-title text-xl">🗂️ Workspace Manager</h2>
              <p className="text-base-content/70 mb-4">
                Manage workspaces, view tabs, and use Tab Mover mode. Perfect for organizing your browser tabs by context.
              </p>
              <div className="card-actions">
                <button 
                  onClick={() => openModal('workspace')}
                  className="btn btn-primary"
                >
                  Open Workspace Manager
                </button>
              </div>
            </div>
          </div>

          {/* Tab Search Modal */}
          <div className="card bg-base-200 shadow-lg">
            <div className="card-body">
              <h2 className="card-title text-xl">🔍 Tab Search</h2>
              <p className="text-base-content/70 mb-4">
                Advanced tab search with include/exclude terms, 3 view modes (detailed, compact, grid), and bulk actions.
              </p>
              <div className="card-actions">
                <button 
                  onClick={() => openModal('search')}
                  className="btn btn-primary"
                >
                  Open Tab Search
                </button>
              </div>
            </div>
          </div>

          {/* Tag Manager Modal */}
          <div className="card bg-base-200 shadow-lg">
            <div className="card-body">
              <h2 className="card-title text-xl">🏷️ Tag Manager</h2>
              <p className="text-base-content/70 mb-4">
                Unified tag management with expandable hierarchy, drag & drop, smart suggestions, and untagged tabs section.
              </p>
              <div className="card-actions">
                <button 
                  onClick={() => openModal('tags')}
                  className="btn btn-primary"
                >
                  Open Tag Manager
                </button>
              </div>
            </div>
          </div>

          {/* Developer Mode Modal */}
          <div className="card bg-base-200 shadow-lg">
            <div className="card-body">
              <h2 className="card-title text-xl">💻 Developer Mode</h2>
              <p className="text-base-content/70 mb-4">
                Development tools with path management, storage profiles, and dynamic query parameters for localhost development.
              </p>
              <div className="card-actions">
                <button 
                  onClick={() => openModal('developer')}
                  className="btn btn-primary"
                >
                  Open Developer Mode
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Usage Instructions */}
        <div className="mt-12 card bg-info/10 border border-info/30">
          <div className="card-body">
            <h3 className="card-title text-info">💡 How to Use</h3>
            <ul className="list-disc list-inside space-y-2 text-sm">
              <li><strong>Click any button above</strong> to open that modal</li>
              <li><strong>All interactions work</strong> - search, filter, select, drag & drop</li>
              <li><strong>Check browser console</strong> to see action events (F12 → Console)</li>
              <li><strong>Close modals</strong> by clicking the X button or outside the modal</li>
              <li><strong>Try different features</strong> - view modes, bulk actions, tag expansion</li>
            </ul>
            
            <div className="mt-4 p-4 bg-base-100 rounded-lg">
              <h4 className="font-semibold mb-2">🔧 For Extension Integration:</h4>
              <code className="text-xs">
                import {`{ TabSearchModal }`} from '@/components/modals';<br/>
                // Then use with your extension data and Chrome APIs
              </code>
            </div>
          </div>
        </div>
      </div>

      {/* Modal Instances */}
      <WorkspaceManagerModal
        isOpen={activeModal === 'workspace'}
        onClose={closeModal}
        onWorkspaceAction={handleAction}
      />

      <TabSearchModal
        isOpen={activeModal === 'search'}
        onClose={closeModal}
        onTabAction={handleAction}
        onBulkAction={handleBulkAction}
      />

      <TagManagerModal
        isOpen={activeModal === 'tags'}
        onClose={closeModal}
        onTagAction={handleAction}
        onTabAction={handleAction}
        onBulkAction={handleBulkAction}
      />

      <DeveloperModeModal
        isOpen={activeModal === 'developer'}
        onClose={closeModal}
        onPathAction={handleAction}
        onStorageAction={handleAction}
        onProfileAction={handleAction}
      />
    </div>
  );
}